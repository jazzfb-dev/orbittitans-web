// Publishing to the channel and the Vault, on schedule or on demand.
import { adminIds, api, db, esc, GRACE, kb, now, t, url, TIERS } from "./core.js";
import { removeFromPaidChats } from "./handlers.js";
import { premiumHourly } from "./premium/index.js";
import { recheckDue } from "../web/watch.js";
import { buildIntro, buildPost, buildQuiz, buildRecap, buildSpark, buildVault, GROUP_SLOTS, londonTime, slotAt, SLOTS } from "./content.js";

const CAPTION_MAX = 1024;
const day = (d) => londonTime(d).day; // dates follow UK time
const dow = (d) => londonTime(d).dow;

// Buttons under every channel post. The share button needs the post's own
// link, so it is added by editing the markup once the message id is known.
export function channelKeyboard(c, post, messageId) {
  const link = messageId ? t.channel(c, messageId) : t.channel(c);
  const shareText = post.cta === "share" ? "OrbitTitans: Web3 research and education on Telegram" : `${plain(post.title)} · via OrbitTitans`;
  const join = post.cta === "research"
    ? url("♛ Read it as a member", t.me(c, "ch_research"))
    : url("♛ Join OrbitTitans", t.me(c, `ch_${post.kind}`));
  return kb(
    [url("↗ Share", t.share(post.cta === "share" ? t.channel(c) : link, shareText)), url("💬 Discuss in the Vault", t.group(c))],
    [join],
  );
}

const plain = (html) => String(html || "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// Sends a post (evergreen HTML or an admin draft with entities) to a chat.
// Returns the sent message or null.
export async function sendPost(env, c, chatId, post, { keyboard = true } = {}) {
  const photo = post.art ? t.art(c, post.art) : null;
  const markup = keyboard ? channelKeyboard(c, post) : undefined;
  const fmt = post.entities ? { entities: post.entities } : { parse_mode: "HTML" };
  const body = post.entities ? post.text : post.caption;
  let msg;
  if (!post.art) {
    msg = await api(env, "sendMessage", { chat_id: chatId, text: body, reply_markup: markup, ...fmt, link_preview_options: { is_disabled: true } });
  } else if (body.length <= CAPTION_MAX) {
    msg = await api(env, "sendPhoto", {
      chat_id: chatId, photo, caption: body, reply_markup: markup,
      ...(post.entities ? { caption_entities: post.entities } : { parse_mode: "HTML" }),
    });
  } else {
    // Long posts: the banner rides as a large link preview above the text (up to 4096 chars).
    msg = await api(env, "sendMessage", {
      chat_id: chatId, text: body, reply_markup: markup, ...fmt,
      link_preview_options: { url: photo, prefer_large_media: true, show_above_text: true },
    });
  }
  if (msg && keyboard) {
    await api(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: msg.message_id, reply_markup: channelKeyboard(c, post, msg.message_id) });
  }
  if (msg && post.poll) {
    await api(env, "sendPoll", {
      chat_id: chatId, question: post.poll.question,
      options: post.poll.options.map((text) => ({ text })), is_anonymous: true,
    });
  }
  return msg;
}

export function draftPost(draft) {
  const text = draft.text;
  const firstLine = text.split("\n").find((l) => l.trim()) || "Update";
  return {
    kind: "draft", art: draft.art, text, entities: draft.entities ? JSON.parse(draft.entities) : [],
    title: esc(firstLine.slice(0, 60)),
  };
}

async function claimSlot(env, slot, kind) {
  const r = await db.run(env, "INSERT OR IGNORE INTO posts (slot, kind, created_at) VALUES (?, ?, ?)", slot, kind, now());
  return r.meta.changes > 0;
}

async function recordPost(env, slot, post, chat, msg) {
  if (!msg) return db.run(env, "DELETE FROM posts WHERE slot = ?", slot); // free the slot for a retry
  return db.run(env, "UPDATE posts SET title = ?, chat = ?, message_id = ? WHERE slot = ?", post.title, chat, msg.message_id, slot);
}

// Picks what goes out in today's channel slot.
export async function channelPostFor(env, c, d = new Date(), { useDrafts = true } = {}) {
  const slot = SLOTS[dow(d)];
  if (slot.kind === "recap") {
    const since = now() - 6.5 * 86400;
    const posts = await db.all(env, "SELECT title, message_id FROM posts WHERE chat = ? AND message_id IS NOT NULL AND created_at > ? AND kind NOT IN ('recap', 'intro', 'spark', 'quiz') ORDER BY created_at", `@${c.channel}`, since);
    // Nothing to recap yet (first week): post the channel intro instead.
    if (posts.length) return { post: buildRecap(posts, c, d) };
    // Introduce the channel once; after that an empty week gets a lesson instead.
    return { post: (await db.get(env, "intro_posted")) ? buildPost("academy", d) : buildIntro(c) };
  }
  if (useDrafts && slot.kind !== "pulse") {
    const draft = await db.first(env, "SELECT * FROM drafts WHERE status = 'queued' ORDER BY id LIMIT 1");
    if (draft) return { post: draftPost(draft), draft };
  }
  return { post: buildPost(slot.kind, d) };
}

export async function runChannel(env, c, d = new Date(), { force = false } = {}) {
  const key = `${day(d)}:channel${force ? `:${now()}` : ""}`;
  const chat = `@${c.channel}`;
  const { post, draft } = await channelPostFor(env, c, d);
  if (!(await claimSlot(env, key, post.kind))) return { skipped: "already posted" };
  const msg = await sendPost(env, c, chat, post);
  await recordPost(env, key, post, chat, msg);
  if (msg && post.kind === "intro") await db.set(env, "intro_posted", now());
  if (msg && draft) await db.run(env, "UPDATE drafts SET status = 'posted', posted_at = ? WHERE id = ?", now(), draft.id);
  return { ok: !!msg, kind: post.kind, message_id: msg?.message_id };
}

export async function publishDraftNow(env, c, draft) {
  const chat = `@${c.channel}`;
  const key = `draft:${draft.id}`;
  const post = draftPost(draft);
  if (!(await claimSlot(env, key, "draft"))) return null;
  const msg = await sendPost(env, c, chat, post);
  await recordPost(env, key, post, chat, msg);
  if (msg) await db.run(env, "UPDATE drafts SET status = 'posted', posted_at = ? WHERE id = ?", now(), draft.id);
  return msg;
}

export async function runGroup(env, c, d = new Date()) {
  // Monday goals and Friday wins get a banner and a pin; other days a light Vault talk prompt.
  const slot = GROUP_SLOTS[dow(d)];
  const key = `${day(d)}:group`;
  const chat = `@${c.group}`;
  const post = slot ? buildPost(slot.kind, d) : buildVault(d);
  if (!(await claimSlot(env, key, post.kind))) return { skipped: "already posted" };
  const markup = kb([url("📡 Channel", t.channel(c)), url("♛ OrbitTitans bot", t.me(c))]);
  const msg = slot
    ? await api(env, "sendPhoto", { chat_id: chat, photo: t.art(c, post.art), caption: post.caption, parse_mode: "HTML", reply_markup: markup })
    : await api(env, "sendMessage", { chat_id: chat, text: post.caption, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });
  await recordPost(env, key, post, chat, msg);
  if (msg && slot) await api(env, "pinChatMessage", { chat_id: chat, message_id: msg.message_id, disable_notification: true });
  return { ok: !!msg, kind: post.kind };
}

export async function runSpark(env, c, d = new Date()) {
  const key = `${day(d)}:spark`;
  const chat = `@${c.channel}`;
  const post = buildSpark(d);
  if (!(await claimSlot(env, key, post.kind))) return { skipped: "already posted" };
  const msg = await sendPost(env, c, chat, post);
  await recordPost(env, key, post, chat, msg);
  return { ok: !!msg, kind: post.kind };
}

export async function runQuiz(env, c, d = new Date()) {
  const key = `${day(d)}:quiz`;
  const chat = `@${c.channel}`;
  const post = buildQuiz(d);
  if (!(await claimSlot(env, key, post.kind))) return { skipped: "already posted" };
  const msg = await api(env, "sendPoll", {
    chat_id: chat, question: post.quiz.question, options: post.quiz.options.map((text) => ({ text })),
    type: "quiz", correct_option_id: post.quiz.correct, explanation: post.quiz.explanation, is_anonymous: true,
    reply_markup: kb([url("↗ Challenge a friend", t.share(t.channel(c), "Can you get today's OrbitTitans quiz right?"))]),
  });
  await recordPost(env, key, { ...post, title: esc(post.title) }, chat, msg);
  return { ok: !!msg, kind: post.kind };
}

// Called every hour. Runs whatever the UK-time timetable says for this hour.
export async function runHour(env, c, d = new Date()) {
  const { slot } = slotAt(d);
  const [core, premium] = await Promise.all([runCoreHour(env, c, d, slot), premiumHourly(env, c, d, slot)]);
  const lt = londonTime(d);
  const watch = lt.dow === 1 && lt.hour === 10 ? await recheckDue(env, c).catch(() => null) : null;
  return { ...core, premium, ...(watch ? { watch } : {}) };
}

async function runCoreHour(env, c, d, slot) {
  if (slot === "spark") return runSpark(env, c, d);
  if (slot === "quiz") return runQuiz(env, c, d);
  if (slot === "vault") return runGroup(env, c, d);
  if (slot === "feature") {
    const [post, expired] = await Promise.all([runChannel(env, c, d), expireMembers(env, c)]);
    return { ...post, expired };
  }
  return { skipped: "nothing scheduled this hour" };
}

// Removes members whose access (paid period + bonus days + a day's grace) has ended,
// and tells them kindly. If removal fails, they are retried on the next run.
export async function expireMembers(env, c) {
  const due = await db.all(env, "SELECT id, tier FROM users WHERE tier IS NOT NULL AND sub_until IS NOT NULL AND sub_until + bonus_days * 86400 < ? LIMIT 200", now() - GRACE);
  for (const u of due) {
    if (!(await removeFromPaidChats(env, c, u.id))) {
      // Removal unconfirmed: keep the tier so tomorrow's sweep retries, and
      // tell the admins instead of failing silently.
      console.warn(`expiry removal failed for user ${u.id}; will retry next sweep`);
      for (const id of await adminIds(env, c)) {
        await api(env, "sendMessage", { chat_id: id, parse_mode: "HTML", text: `⚠️ Could not remove expired member <code>${u.id}</code> from the paid chats. Check the bot still has Ban users there. It will retry on the next daily sweep.` });
      }
      continue;
    }
    // Bonus days extended this membership once; consume them so a later
    // membership does not get them again.
    await db.run(env, "UPDATE users SET tier = NULL, bonus_days = 0 WHERE id = ?", u.id);
    const tier = TIERS[u.tier];
    await api(env, "sendMessage", {
      chat_id: u.id, parse_mode: "HTML",
      text: `Your <b>${tier?.name || "OrbitTitans"}</b> membership has ended. Thank you for being part of the orbit. ♛\n\nThe free channel and the Vault are always open, and you can come back any time.`,
      reply_markup: kb([url(`Renew ${tier?.name || ""} ★${tier?.stars || ""}`.trim(), t.me(c, `tier_${u.tier}`))], [url("📡 Free channel", t.channel(c))]),
    });
  }
  return due.length;
}
