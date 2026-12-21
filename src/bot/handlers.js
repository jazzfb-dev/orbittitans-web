// Handles every Telegram update: private chats, the Vault group, payments and admin tools.
import { accessUntil, activeTier, adminIds, api, apiDetailed, cb, db, esc, GRACE, isAdmin, kb, mention, now, paidChats, REFERRAL_BONUS_DAYS, refCode, refId, SUB_PERIOD, t, TIERS, touchUser, url } from "./core.js";
import { buildPost, buildQuiz, buildSpark, buildVault, SLOTS } from "./content.js";
import { channelPostFor, publishDraftNow, runChannel, sendPost } from "./scheduler.js";
import { setAdminCommands } from "./setup.js";
import { launch } from "./launch.js";
import { premiumCallback, premiumCommand } from "./premium/index.js";
import { scanCommand } from "./scan.js";
import { suggestCommand } from "./suggest.js";
import { forumModCallback } from "../web/forum-mod.js";

// The Orbit forum opens as a Mini App so sign-in is automatic.
function orbitInvite(env, c, chatId) {
  return api(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: "♛ <b>The Orbit</b> is the OrbitTitans community forum.\n\nAsk questions, share lessons and help each other stay safe. Tap below to open it, you're signed in automatically.",
    reply_markup: { inline_keyboard: [[{ text: "♛ Open The Orbit", web_app: { url: `${c.site}/orbit` } }]] },
  });
}

const ARTS = ["announce", "monday", "research", "academy", "safety", "live", "invite", "members"];
const RULES_SHORT = "Vault rules: 1) Be kind. 2) No spam, shilling or paid promos. 3) No DMs selling anything. 4) Admins never DM first. 5) Education only, not financial advice.";
const RULES = `<b>Vault rules</b> ♛

1. Be kind. Everyone starts somewhere.
2. No spam, shilling, referral links or paid promos.
3. No unsolicited DMs. Admins will <b>never</b> DM you first.
4. Share sources and context, not just tickers.
5. Education only, not financial advice. Do your own research.

Break them and you may be removed. Keep them and the Vault stays worth being in.`;

export async function handleUpdate(update, env, c) {
  if (update.pre_checkout_query) return preCheckout(update.pre_checkout_query, env);
  if (update.chat_join_request) return onJoinRequest(update.chat_join_request, env, c);
  if (update.callback_query) return onCallback(update.callback_query, env, c);
  const m = update.message;
  if (!m || !m.from) return;
  if (m.successful_payment) return onPayment(m, env, c);
  if (m.chat.type === "private") return onPrivate(m, env, c);
  if (m.chat.type === "group" || m.chat.type === "supergroup") return onGroup(m, env, c);
}

/* ---------- Private chat ---------- */

function startCaption(u) {
  return `<b>Welcome to OrbitTitans, ${esc(u.first_name || "Titan")}.</b> ♛

Intelligence for the next orbit: research, a crypto academy and a community of serious builders, all inside Telegram.

Where would you like to start?`;
}
const startKeyboard = (c) => kb(
  [cb("♛ Memberships", "m:tiers"), cb("🏛 Members hub", "hub")],
  [url("📡 Free channel", t.channel(c)), url("💬 The Vault", t.group(c))],
  [cb("🤝 Invite friends", "m:invite"), cb("❔ Help", "m:help")],
);

function tiersView(c) {
  const lines = Object.values(TIERS).map((x) => `<b>${x.name}</b>  ·  ★${x.stars.toLocaleString("en-US")} a month\n${x.blurb}`).join("\n\n");
  return {
    caption: `<b>Choose your orbit.</b>\n\n${lines}\n\nPaid in Telegram Stars. Renews monthly, cancel any time.`,
    reply_markup: kb(
      Object.entries(TIERS).map(([k, x]) => cb(`${x.name} ★${x.stars.toLocaleString("en-US")}`, `t:${k}`)),
      [url("Compare on the website", `${c.site}/#memberships`)],
      [cb("‹ Back", "m:home")],
    ),
  };
}

async function tierView(env, c, user, key) {
  const x = TIERS[key];
  const row = await db.first(env, "SELECT tier, sub_until, bonus_days FROM users WHERE id = ?", user.id);
  const current = activeTier(row);
  if (current && TIERS[current].rank >= x.rank) {
    return {
      caption: `You are already a <b>${TIERS[current].name}</b> member, which includes everything in ${x.name}. ♛

Tap /subscription for your access links.`,
      reply_markup: kb([cb("‹ All memberships", "m:tiers")]),
    };
  }
  const link = await api(env, "createInvoiceLink", {
    title: `OrbitTitans ${x.name}`,
    description: `${x.name} membership for 30 days. ${x.perks.join(" · ")}`.slice(0, 255),
    payload: `sub:${key}:${user.id}`,
    currency: "XTR",
    prices: [{ label: `${x.name} · 30 days`, amount: x.stars }],
    subscription_period: SUB_PERIOD,
  });
  const upgrade = current ? `\n\nUpgrading from ${TIERS[current].name}: your ${TIERS[current].name} subscription is cancelled automatically, so you never pay twice.` : "";
  return {
    caption: `<b>${x.name}</b>  ·  ★${x.stars.toLocaleString("en-US")} a month\n<i>${x.blurb}</i>\n\n${x.perks.map((p) => `✓ ${p}`).join("\n")}\n\nCheckout runs on Telegram's own payment sheet. Your access link arrives here the moment you pay.${upgrade}\n\n<i>By paying you agree to our <a href="${c.site}/terms.html">Terms</a>. Education only, not financial advice.</i>`,
    reply_markup: kb(
      link ? [url(`Pay ★${x.stars.toLocaleString("en-US")} with Stars`, link)] : [],
      [url("📄 Terms", `${c.site}/terms.html`), cb("‹ All memberships", "m:tiers")],
    ),
  };
}

// Join-request links for the paid chats. The bot approves a request only from an
// active member, so a forwarded link is useless to anyone else.
async function accessButtons(env, c, userId, tierKey) {
  const paid = await paidChats(env, c);
  const chats = [[paid.members, "🔓 Enter the members group"], [tierKey === "council" ? paid.council : "", "♛ Enter the Council"]].filter(([id]) => id);
  const rows = [];
  for (const [chat, label] of chats) {
    const link = await api(env, "createChatInviteLink", { chat_id: chat, name: `${tierKey} ${userId}`.slice(0, 32), creates_join_request: true, expire_date: now() + 7 * 86400 });
    if (link) rows.push([url(label, link.invite_link)]);
  }
  return rows;
}

async function inviteView(env, c, user) {
  const link = t.me(c, `ref_${refCode(user.id)}`);
  const invited = await db.first(env, "SELECT COUNT(*) AS n FROM users WHERE referred_by = ?", user.id);
  const paid = await db.first(env, "SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN payments p ON p.user_id = u.id WHERE u.referred_by = ?", user.id);
  return {
    caption: `<b>Bring a Titan.</b> 🤝

Your personal link:
<code>${link}</code>

Invited: <b>${invited?.n ?? 0}</b>  ·  Joined the club: <b>${paid?.n ?? 0}</b>

Every friend who becomes a member gives you <b>+${REFERRAL_BONUS_DAYS} days</b> of membership access, and the days stack. Tap share and send it to a friend or group.`,
    reply_markup: kb(
      [url("↗ Share my link", t.share(link, "Join me on OrbitTitans: Web3 research, an academy and a great community on Telegram."))],
      [cb("‹ Back", "m:home")],
    ),
  };
}

function helpView(c, admin) {
  const adminLines = admin ? `

<b>Admin</b>
Send me any text to draft a channel post.
/schedule  the weekly rhythm and queue
/preview  see tomorrow's feature here first
/postnow  publish today's feature now
/stats  members, payments and referrals
/launch  set chat descriptions and pin welcome posts
/reply <i>id text</i>  answer a support message
/refund <i>id</i>  refund and cancel a membership
/setmembers  (in a private group) make it the members group
<b>Premium:</b> /note /brief /event /questions /cancelevent /requests /answer /adddeal /enddeal` : "";
  return {
    caption: `<b>How can I help?</b>

/start  main menu
/hub  members hub: academy, research, events, tools
/academy · /events · /prices · /alerts · /request
/invite  your personal invite link
/subscription  your membership
/support <i>message</i>  talk to the team
/paysupport  help with a payment
/terms  terms and privacy
/rules  community rules${adminLines}`,
    reply_markup: kb([url("📡 Channel", t.channel(c)), url("💬 Vault", t.group(c))], [cb("‹ Back", "m:home")]),
  };
}

async function sendMenu(env, c, chatId, view, art = "start") {
  return api(env, "sendPhoto", { chat_id: chatId, photo: t.art(c, art), caption: view.caption, parse_mode: "HTML", reply_markup: view.reply_markup });
}

async function onPrivate(m, env, c) {
  const u = m.from;
  const existed = await db.first(env, "SELECT id FROM users WHERE id = ?", u.id);
  await touchUser(env, u);
  const admin = await isAdmin(env, c, u.id);
  const text = m.text || "";
  const [cmd, ...rest] = text.trim().split(/\s+/);
  const arg = rest.join(" ");
  const command = cmd?.startsWith("/") ? cmd.split("@")[0].toLowerCase() : null;

  if (command === "/start") {
    const p = rest[0] || "";
    if (p.startsWith("ref_") && !existed) {
      const inviter = refId(p.slice(4));
      if (inviter && inviter !== u.id) await db.run(env, "UPDATE users SET referred_by = ? WHERE id = ? AND referred_by IS NULL", inviter, u.id);
    }
    if (p.startsWith("tier_") && TIERS[p.slice(5)]) return sendMenu(env, c, m.chat.id, await tierView(env, c, u, p.slice(5)), "members");
    if (p === "invite") return sendMenu(env, c, m.chat.id, await inviteView(env, c, u), "invite");
    if (p === "orbit") return orbitInvite(env, c, m.chat.id);
    if (p === "members") return sendMenu(env, c, m.chat.id, tiersView(c), "members");
    if (/^note_\d+$/.test(p) && (await premiumCommand(env, c, m, "/research", p.slice(5)))) return;
    if (p === "support") return api(env, "sendMessage", { chat_id: m.chat.id, text: "Write /support followed by your question, and the team will reply right here. 💬" });
    return sendMenu(env, c, m.chat.id, { caption: startCaption(u), reply_markup: startKeyboard(c) });
  }
  if (command === "/orbit" || command === "/forum") return orbitInvite(env, c, m.chat.id);
  if (command === "/scan") return scanCommand(env, c, m, arg);
  if (command === "/suggest") return suggestCommand(env, c, m, arg);
  if (command === "/invite") return sendMenu(env, c, m.chat.id, await inviteView(env, c, u), "invite");
  if (command === "/help") return sendMenu(env, c, m.chat.id, helpView(c, admin), "start");
  if (command === "/rules") return api(env, "sendMessage", { chat_id: m.chat.id, text: RULES, parse_mode: "HTML" });
  if (command === "/members" || command === "/tiers") return sendMenu(env, c, m.chat.id, tiersView(c), "members");
  if (command === "/subscription") return subscription(env, c, m.chat.id, u);
  if (command === "/support") return support(env, c, m, arg);
  if (command === "/paysupport") {
    if (arg) return support(env, c, m, `[Payment] ${arg}`);
    return api(env, "sendMessage", {
      chat_id: m.chat.id, parse_mode: "HTML",
      text: "<b>Payment support</b> 💳\n\nFor a missing access link, a refund request or a billing question, write <code>/paysupport</code> followed by the details and the team will reply here.\n\nTo cancel a membership, open Telegram <b>Settings › My Stars</b>. Tap /subscription for fresh access links.",
    });
  }
  if (command === "/terms") {
    return api(env, "sendMessage", {
      chat_id: m.chat.id, parse_mode: "HTML",
      text: "<b>Terms and privacy</b>\n\nMemberships are monthly Telegram Stars subscriptions that you can cancel any time in Settings › My Stars. OrbitTitans is education only, not financial advice.",
      reply_markup: kb([url("📄 Terms", `${c.site}/terms.html`), url("🔒 Privacy", `${c.site}/privacy.html`)]),
    });
  }
  if (command === "/whoami") return api(env, "sendMessage", { chat_id: m.chat.id, text: `Your Telegram id is <code>${u.id}</code>.`, parse_mode: "HTML" });
  if (command === "/claim") return claim(env, c, m.chat.id, u);

  if (admin) {
    if (command === "/schedule") return schedule(env, c, m.chat.id);
    if (command === "/preview") return preview(env, c, m.chat.id, arg);
    if (command === "/postnow") {
      const r = await runChannel(env, c, new Date(), { force: true });
      return api(env, "sendMessage", { chat_id: m.chat.id, text: r.ok ? `Posted ${r.kind} to the channel. ✓` : "That did not post. Check the bot is an admin in the channel." });
    }
    if (command === "/stats") return stats(env, m.chat.id);
    if (command === "/refund") return refund(env, c, m.chat.id, Number(rest[0]));
    if (command === "/launch") {
      const report = await launch(env, c, arg === "again");
      return api(env, "sendMessage", { chat_id: m.chat.id, text: report, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    }
    if (command === "/reply") {
      const [id, ...words] = rest;
      if (!Number(id) || !words.length) return api(env, "sendMessage", { chat_id: m.chat.id, text: "Use: /reply <user id> <message>" });
      const sent = await api(env, "sendMessage", { chat_id: Number(id), text: `💬 <b>OrbitTitans team</b>\n\n${esc(words.join(" "))}`, parse_mode: "HTML" });
      return api(env, "sendMessage", { chat_id: m.chat.id, text: sent ? "Sent. ✓" : "Could not deliver. They may have blocked the bot." });
    }
    if (!command && text) return newDraft(env, c, m);
  }
  if (command && (await premiumCommand(env, c, m, command, arg))) return;
  if (!command && text) {
    return api(env, "sendMessage", { chat_id: m.chat.id, text: "Thanks for the message! To reach the team, write /support followed by your question. Or tap /start for the menu." });
  }
  return api(env, "sendMessage", { chat_id: m.chat.id, text: "I did not catch that. Tap /help to see what I can do." });
}

async function subscription(env, c, chatId, u) {
  const row = await db.first(env, "SELECT tier, sub_until, bonus_days FROM users WHERE id = ?", u.id);
  const key = activeTier(row);
  const tier = key && TIERS[key];
  const bonus = Number(row?.bonus_days || 0);
  const text = tier
    ? `You are a <b>${tier.name}</b> member. ♛\nAccess through <b>${new Date(accessUntil(row) * 1000).toUTCString().slice(0, 16)}</b>${bonus ? ` (includes ${bonus} referral bonus days)` : ""}, renewing automatically.\n\nYour access links are below. To cancel or manage the subscription, open Telegram <b>Settings › My Stars</b>. Access continues to the end of the paid period.`
    : `You do not have an active membership yet. The free channel and the Vault are always open.${bonus ? `\n\nYou have <b>${bonus} bonus days</b> from referrals waiting for when you join.` : ""}`;
  const access = tier ? await accessButtons(env, c, u.id, key) : [];
  return api(env, "sendMessage", {
    chat_id: chatId, text, parse_mode: "HTML",
    reply_markup: kb(...access, tier ? [] : [cb("♛ See memberships", "m:tiers")], [cb("💬 Support", "m:support")]),
  });
}

async function support(env, c, m, arg) {
  if (!arg) return api(env, "sendMessage", { chat_id: m.chat.id, text: "Write /support followed by your question, for example:\n/support I paid but did not get my link\n\nThe team will reply right here." });
  const admins = await adminIds(env, c);
  for (const id of admins) {
    await api(env, "sendMessage", {
      chat_id: id, parse_mode: "HTML",
      text: `🛟 <b>Support</b> from ${mention(m.from)}${m.from.username ? ` @${esc(m.from.username)}` : ""}\n\n${esc(arg)}\n\nReply with:\n<code>/reply ${m.from.id} </code>`,
    });
  }
  return api(env, "sendMessage", { chat_id: m.chat.id, text: admins.length ? "Got it. The team will reply here as soon as they can. 🙏" : "Thanks. Support is being set up, please try again soon." });
}

async function claim(env, c, chatId, u) {
  const open = Number(await db.get(env, "claim_open_until")) || 0;
  const existing = await adminIds(env, c);
  if (existing.includes(u.id)) return api(env, "sendMessage", { chat_id: chatId, text: "You are already an admin. ✓" });
  if (existing.length || now() > open) return api(env, "sendMessage", { chat_id: chatId, text: "Admin claim is closed. Ask an existing admin to add your id to ADMIN_IDS." });
  // Only the first claim wins, even if two arrive at once.
  const won = await db.run(env, "INSERT INTO kv (k, v) VALUES ('admins', ?) ON CONFLICT(k) DO NOTHING", String(u.id));
  if (!won.meta.changes) return api(env, "sendMessage", { chat_id: chatId, text: "Admin claim is closed." });
  await db.set(env, "claim_open_until", "0");
  await setAdminCommands(env, [u.id]);
  return api(env, "sendMessage", { chat_id: chatId, text: "You are now the bot admin. ✓\n\nSend me any text and I will turn it into a channel post with art. Tap /help for admin tools." });
}

/* ---------- Admin tools ---------- */

const draftKeyboard = (d) => kb(
  [cb(`🖼 Art: ${d.art} ↻`, `d:art:${d.id}`)],
  [cb("🚀 Publish now", `d:pub:${d.id}`), cb("🗓 Next slot", `d:q:${d.id}`)],
  [cb("🗑 Discard", `d:x:${d.id}`)],
);

async function newDraft(env, c, m) {
  const r = await db.run(env, "INSERT INTO drafts (text, entities, art, created_at) VALUES (?, ?, 'announce', ?)", m.text, JSON.stringify(m.entities || []), now());
  const id = r.meta.last_row_id;
  if (!id) return api(env, "sendMessage", { chat_id: m.chat.id, text: "Drafts need the database. Add the D1 binding first." });
  const d = await db.first(env, "SELECT * FROM drafts WHERE id = ?", id);
  await api(env, "sendMessage", { chat_id: m.chat.id, text: "Here is your post as it will look. Pick the art, then publish or queue it. ✍️" });
  return previewDraft(env, c, m.chat.id, d);
}

async function previewDraft(env, c, chatId, d) {
  const post = { kind: "draft", art: d.art, text: d.text, entities: JSON.parse(d.entities || "[]"), title: "" };
  const msg = await sendPost(env, c, chatId, post, { keyboard: false });
  if (msg) await api(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: msg.message_id, reply_markup: draftKeyboard(d) });
  return msg;
}

async function schedule(env, c, chatId) {
  const queued = await db.all(env, "SELECT id, substr(text, 1, 40) AS t FROM drafts WHERE status = 'queued' ORDER BY id");
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const rhythm = [1, 2, 3, 4, 5, 6, 0].map((i) => `${names[i]}  ${SLOTS[i].tag}`).join("\n");
  const q = queued.length ? queued.map((d) => `#${d.id}  ${esc(d.t)}…`).join("\n") : "Nothing queued. Evergreen posts will run.";
  return api(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `<b>Daily timetable</b> (UK time)
<pre>            Mon–Fri  Sat–Sun
Spark       08:00    10:00
Feature     13:00    14:00
Quiz        17:00    18:00
Vault talk  19:00    19:00</pre>
<b>Feature by day</b>
<pre>${rhythm}</pre>
Vault: Mon goals and Fri wins (pinned), other days a talk prompt.

<b>Queue</b> (replaces the next feature, except Fri poll and Sun recap)
${q}`,
  });
}

async function preview(env, c, chatId, kind) {
  if (kind === "spark") return sendPost(env, c, chatId, buildSpark(), { keyboard: false });
  if (kind === "vault") return api(env, "sendMessage", { chat_id: chatId, text: buildVault().caption, parse_mode: "HTML" });
  if (kind === "quiz") {
    const q = buildQuiz().quiz;
    return api(env, "sendPoll", { chat_id: chatId, question: q.question, options: q.options.map((text) => ({ text })), type: "quiz", correct_option_id: q.correct, explanation: q.explanation });
  }
  if (kind && Object.values(SLOTS).some((s) => s.kind === kind) && kind !== "recap") {
    return sendPost(env, c, chatId, buildPost(kind), { keyboard: false });
  }
  const tomorrow = new Date(Date.now() + 86400000);
  const { post } = await channelPostFor(env, c, tomorrow);
  await api(env, "sendMessage", { chat_id: chatId, text: `Tomorrow's feature (${post.kind}). Also try /preview spark, quiz, vault, academy, safety, research, pulse, terms or monday.` });
  return sendPost(env, c, chatId, post, { keyboard: false });
}

// Cancels all of a member's Stars subscriptions, refunds their latest payment and removes their access.
async function refund(env, c, chatId, userId) {
  const say = (text) => api(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML" });
  if (!userId) return say("Use: <code>/refund &lt;user id&gt;</code>. Your own id is in /whoami.");
  const p = await db.first(env, "SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", userId);
  if (!p) return say("No payment found for that user.");
  const perTier = await db.all(env, "SELECT charge_id FROM payments p WHERE user_id = ? AND created_at = (SELECT MAX(created_at) FROM payments WHERE user_id = p.user_id AND tier = p.tier)", userId);
  for (const s of perTier) await api(env, "editUserStarSubscription", { user_id: userId, telegram_payment_charge_id: s.charge_id, is_canceled: true });
  const refunded = await api(env, "refundStarPayment", { user_id: userId, telegram_payment_charge_id: p.charge_id });
  const removed = await removeFromPaidChats(env, c, userId);
  // Bonus days are consumed with the refunded membership, so they cannot
  // extend a later one. If removal failed, keep the tier with an elapsed
  // sub_until so the daily expiry sweep retries the removal.
  if (removed) await db.run(env, "UPDATE users SET tier = NULL, sub_until = NULL, bonus_days = 0 WHERE id = ?", userId);
  else await db.run(env, "UPDATE users SET sub_until = 0, bonus_days = 0 WHERE id = ?", userId);
  return say(`${refunded ? `Refunded ★${p.amount}` : "The refund did not go through (it may already be refunded)"}, cancelled the subscription${removed ? " and removed access" : ", but could not remove them from every paid chat. Check the bot still has Ban users there"}. ${refunded && removed ? "✓" : "⚠️"}`);
}

// True only when every paid chat confirms the user is out. A "user not found"
// error counts as confirmed; any other failure (bot lost admin, API error)
// returns false so callers keep the member queued for a retry instead of
// silently clearing their tier while they stay in the chat.
export async function removeFromPaidChats(env, c, userId) {
  const paid = await paidChats(env, c);
  const notFound = (d) => /user not found|member not found|PARTICIPANT_ID_INVALID|USER_ID_INVALID/i.test(d || "");
  let ok = true;
  for (const chat of [paid.members, paid.council].filter(Boolean)) {
    const { result: member, description } = await apiDetailed(env, "getChatMember", { chat_id: chat, user_id: userId });
    if (!member) {
      if (!notFound(description)) ok = false;
      continue;
    }
    if (["left", "kicked"].includes(member.status)) continue;
    const banned = await apiDetailed(env, "banChatMember", { chat_id: chat, user_id: userId, until_date: now() + 60 });
    if (!banned.result) {
      if (!notFound(banned.description)) ok = false;
      continue;
    }
    await api(env, "unbanChatMember", { chat_id: chat, user_id: userId, only_if_banned: true });
  }
  return ok;
}

async function stats(env, chatId) {
  const q = (sql, ...a) => db.first(env, sql, ...a).then((r) => r?.n ?? 0);
  const [users, members, stars, refs, vault] = await Promise.all([
    q("SELECT COUNT(*) AS n FROM users"),
    q("SELECT COUNT(*) AS n FROM users WHERE tier IS NOT NULL"),
    q("SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE created_at > ?", now() - 30 * 86400),
    q("SELECT COUNT(*) AS n FROM users WHERE referred_by IS NOT NULL"),
    q("SELECT COUNT(*) AS n FROM users WHERE in_group_since > ?", now() - 7 * 86400),
  ]);
  const byTier = await db.all(env, "SELECT tier, COUNT(*) AS n FROM users WHERE tier IS NOT NULL GROUP BY tier");
  return api(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `<b>OrbitTitans · stats</b>\n<pre>Bot users        ${users}\nActive members   ${members}\n${byTier.map((r) => `  ${r.tier.padEnd(15)}${r.n}`).join("\n")}\nStars, 30 days   ★${stars}\nReferred users   ${refs}\nVault joins, 7d  ${vault}</pre>`,
  });
}

/* ---------- Callbacks ---------- */

async function onCallback(q, env, c) {
  const data = q.data || "";
  const chatId = q.message?.chat.id;
  const messageId = q.message?.message_id;
  const answer = (extra = {}) => api(env, "answerCallbackQuery", { callback_query_id: q.id, ...extra });

  if (data === "rules") return answer({ text: RULES_SHORT, show_alert: true });
  if (data.startsWith("fo:")) return forumModCallback(env, c, q);
  if (await premiumCallback(env, c, q)) return;

  // Menus edit the photo card in place; from a plain text message they send a new card.
  const edit = (view, art) => (q.message?.photo
    ? api(env, "editMessageCaption", { chat_id: chatId, message_id: messageId, caption: view.caption, parse_mode: "HTML", reply_markup: view.reply_markup })
    : sendMenu(env, c, chatId, view, art));
  if (data === "m:home") { await answer(); return edit({ caption: startCaption(q.from), reply_markup: startKeyboard(c) }, "start"); }
  if (data === "m:tiers") { await answer(); return edit(tiersView(c), "members"); }
  if (data === "m:invite") { await answer(); return edit(await inviteView(env, c, q.from), "invite"); }
  if (data === "m:help") { await answer(); return edit(helpView(c, await isAdmin(env, c, q.from.id)), "start"); }
  if (data === "m:support") return answer({ text: "Write /support followed by your question and the team will reply in this chat.", show_alert: true });
  if (data.startsWith("t:") && TIERS[data.slice(2)]) { await answer(); return edit(await tierView(env, c, q.from, data.slice(2)), "members"); }

  if (data.startsWith("d:")) {
    if (!(await isAdmin(env, c, q.from.id))) return answer({ text: "Admins only." });
    const [, action, idStr] = data.split(":");
    const d = await db.first(env, "SELECT * FROM drafts WHERE id = ?", Number(idStr));
    if (!d || d.status === "posted" || d.status === "discarded") return answer({ text: "This draft is already done." });
    if (action === "art") {
      const art = ARTS[(ARTS.indexOf(d.art) + 1) % ARTS.length];
      await db.run(env, "UPDATE drafts SET art = ? WHERE id = ?", art, d.id);
      await answer({ text: `Art: ${art}` });
      const nd = { ...d, art };
      if (q.message?.photo) {
        return api(env, "editMessageMedia", {
          chat_id: chatId, message_id: messageId,
          media: { type: "photo", media: t.art(c, art), caption: d.text, caption_entities: JSON.parse(d.entities || "[]") },
          reply_markup: draftKeyboard(nd),
        });
      }
      await api(env, "deleteMessage", { chat_id: chatId, message_id: messageId });
      return previewDraft(env, c, chatId, nd);
    }
    if (action === "pub") {
      const msg = await publishDraftNow(env, c, d);
      await answer({ text: msg ? "Published ✓" : "Could not publish. Is the bot an admin in the channel?", show_alert: !msg });
      if (msg) return api(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: kb([url("✓ Published · open post", t.channel(c, msg.message_id))]) });
      return;
    }
    if (action === "q") {
      await db.run(env, "UPDATE drafts SET status = 'queued' WHERE id = ?", d.id);
      await answer({ text: "Queued for the next channel slot ✓" });
      return api(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: kb([cb("🗓 Queued · publish now instead", `d:pub:${d.id}`)], [cb("🗑 Remove from queue", `d:x:${d.id}`)]) });
    }
    if (action === "x") {
      await db.run(env, "UPDATE drafts SET status = 'discarded' WHERE id = ?", d.id);
      await answer({ text: "Discarded" });
      return api(env, "deleteMessage", { chat_id: chatId, message_id: messageId });
    }
  }
  return answer();
}

/* ---------- Vault group ---------- */

async function onGroup(m, env, c) {
  const isVault = (m.chat.username || "").toLowerCase() === c.group.toLowerCase();

  if (m.new_chat_members?.length) {
    const people = m.new_chat_members.filter((u) => !u.is_bot);
    const paid = await paidChats(env, c);
    const paidKind = String(m.chat.id) === String(paid.members) ? "members" : String(m.chat.id) === String(paid.council) ? "council" : null;
    if (paidKind) return guardPaidChat(env, c, m, people, paidKind);
    for (const u of people) await touchUser(env, u, { inGroup: isVault });
    await api(env, "deleteMessage", { chat_id: m.chat.id, message_id: m.message_id }); // tidy the join notice
    if (!people.length || !isVault) return;
    const names = people.map(mention).join(", ");
    const prev = await db.get(env, "last_welcome");
    const sent = await api(env, "sendPhoto", {
      chat_id: m.chat.id, photo: t.art(c, "welcome"), parse_mode: "HTML",
      caption: `Welcome to the Vault, ${names}! 👋

Glad you are here. Quick start:
▸ Say hi and tell us what you are into
▸ Free research drops daily in the channel
▸ Questions are always welcome, no matter how basic`,
      reply_markup: kb([cb("📜 Rules", "rules"), url("📡 Channel", t.channel(c))], [url("♛ Explore OrbitTitans", t.me(c, "vault"))]),
    });
    if (sent) await db.set(env, "last_welcome", sent.message_id);
    if (prev) await api(env, "deleteMessage", { chat_id: m.chat.id, message_id: Number(prev) }); // one welcome on screen at a time
    return;
  }
  if (m.left_chat_member) return api(env, "deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });

  const text = m.text || m.caption || "";
  const command = text.startsWith("/") ? text.split(/\s+/)[0].split("@")[0].toLowerCase() : null;
  if (command === "/rules") return api(env, "sendMessage", { chat_id: m.chat.id, text: RULES, parse_mode: "HTML", reply_to_message_id: m.message_id });
  if (command === "/links" || command === "/start") {
    return api(env, "sendMessage", {
      chat_id: m.chat.id, text: "<b>OrbitTitans links</b> ♛", parse_mode: "HTML", reply_to_message_id: m.message_id,
      reply_markup: kb([url("📡 Channel", t.channel(c)), url("♛ Bot", t.me(c))], [url("🌐 Website", c.site)]),
    });
  }
  if (command === "/setmembers" || command === "/setcouncil") return linkPaidChat(env, c, m, command === "/setcouncil" ? "council" : "members");
  if (command === "/invite") {
    return api(env, "sendMessage", {
      chat_id: m.chat.id, text: "Get your personal invite link in a private chat with me. 🤝", reply_to_message_id: m.message_id,
      reply_markup: kb([url("🤝 Get my invite link", t.me(c, "invite"))]),
    });
  }

  // Light anti-spam: links from people who joined in the last 24 hours are removed.
  // Needs privacy mode off (BotFather › Bot Settings › Group Privacy) so the bot sees messages.
  const hasLink = (m.entities || m.caption_entities || []).some((e) => e.type === "url" || e.type === "text_link") || /t\.me\/|https?:\/\//i.test(text);
  if (isVault && hasLink && !m.sender_chat) {
    const row = await db.first(env, "SELECT in_group_since FROM users WHERE id = ?", m.from.id);
    if (row?.in_group_since && now() - row.in_group_since < 86400 && !(await isAdmin(env, c, m.from.id))) {
      await api(env, "deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });
    }
  }
}

// Anyone who lands in a paid chat without an active membership (added by someone,
// or via an old link) is removed and told how to join properly.
async function guardPaidChat(env, c, m, people, kind) {
  for (const u of people) {
    const row = await touchUser(env, u);
    const tier = activeTier(row);
    const allowed = (await isAdmin(env, c, u.id)) || (tier && (kind === "members" || tier === "council"));
    if (allowed) continue;
    await api(env, "banChatMember", { chat_id: m.chat.id, user_id: u.id, until_date: now() + 60 });
    await api(env, "unbanChatMember", { chat_id: m.chat.id, user_id: u.id, only_if_banned: true });
  }
}

export async function onJoinRequest(r, env, c) {
  const paid = await paidChats(env, c);
  const kind = String(r.chat.id) === String(paid.members) ? "members" : String(r.chat.id) === String(paid.council) ? "council" : null;
  if (!kind) return;
  const row = await touchUser(env, r.from);
  const tier = activeTier(row);
  const ok = (await isAdmin(env, c, r.from.id)) || (tier && (kind === "members" || tier === "council"));
  await api(env, ok ? "approveChatJoinRequest" : "declineChatJoinRequest", { chat_id: r.chat.id, user_id: r.from.id });
  await api(env, "sendMessage", {
    chat_id: r.user_chat_id || r.from.id, parse_mode: "HTML",
    text: ok ? "You are in. Welcome to the inner orbit! ♛" : `This room is for ${kind === "council" ? "Council" : "OrbitTitans"} members. Choose a membership and you will get your own access link straight away.`,
    reply_markup: ok ? undefined : kb([cb("♛ See memberships", "m:tiers")]),
  });
}

// Run inside a private group by an admin to make it the paid members (or Council) group.
async function linkPaidChat(env, c, m, which) {
  const reply = (text) => api(env, "sendMessage", { chat_id: m.chat.id, text, parse_mode: "HTML" });
  if (!(await isAdmin(env, c, m.from.id))) return;
  if (m.chat.username) return reply("This group has a public link, so anyone could join for free. Make it private first (Group settings › Group type › Private), then send the command again.");
  const me = await api(env, "getMe");
  const rights = me ? await api(env, "getChatMember", { chat_id: m.chat.id, user_id: me.id }) : null;
  const missing = [];
  if (rights?.status !== "administrator") missing.push("make me an admin");
  else {
    if (!rights.can_invite_users) missing.push("Invite users");
    if (!rights.can_restrict_members) missing.push("Ban users");
  }
  if (missing.length) return reply(`Almost there. Please ${missing.length === 1 && missing[0] === "make me an admin" ? "make me an admin" : `turn on <b>${missing.join("</b> and <b>")}</b> for me`} in this group, then send the command again.`);
  await db.set(env, which === "council" ? "council_chat" : "members_chat", String(m.chat.id));
  await api(env, "deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });
  return reply(which === "council"
    ? "♛ <b>Council room linked.</b> Council members get a one-time invite here after they pay, and are removed if their membership ends."
    : "♛ <b>Members group linked.</b> Every paid member gets a one-time invite here after they pay, and is removed a day after their membership ends.");
}

/* ---------- Payments (Telegram Stars) ---------- */

async function preCheckout(q, env) {
  const [kind, tier] = (q.invoice_payload || "").split(":");
  const ok = kind === "sub" && TIERS[tier] && q.currency === "XTR" && q.total_amount === TIERS[tier].stars;
  return api(env, "answerPreCheckoutQuery", { pre_checkout_query_id: q.id, ok: !!ok, ...(ok ? {} : { error_message: "This invoice is out of date. Please open the bot and try again." }) });
}

async function onPayment(m, env, c) {
  const p = m.successful_payment;
  const [, tierKey] = (p.invoice_payload || "").split(":");
  const tier = TIERS[tierKey];
  if (!tier) return;
  const u = m.from;
  const before = await touchUser(env, u);
  if (await db.first(env, "SELECT 1 AS x FROM payments WHERE charge_id = ?", p.telegram_payment_charge_id)) return; // already handled
  const until = p.subscription_expiration_date || now() + SUB_PERIOD;

  // Keep the highest active tier. A renewal of a lower tier never downgrades a member.
  const current = activeTier(before);
  if (!current || TIERS[current].rank <= tier.rank) {
    await db.run(env, "UPDATE users SET tier = ?, sub_until = ? WHERE id = ?", tierKey, until, u.id);
  }
  // Recorded last, so a failure above is retried by Telegram (the webhook returns 500).
  await db.run(env, "INSERT OR IGNORE INTO payments (charge_id, user_id, tier, amount, recurring, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    p.telegram_payment_charge_id, u.id, tierKey, p.total_amount, p.is_recurring ? 1 : 0, now());

  const renewal = p.is_recurring && !p.is_first_recurring;
  if (renewal) {
    return api(env, "sendMessage", { chat_id: u.id, parse_mode: "HTML", text: `Your <b>${tier.name}</b> membership renewed. Thank you for staying in the orbit. ♛` });
  }

  // Upgrades: cancel lower-tier subscriptions so the member never pays twice.
  const lower = await db.all(env, "SELECT tier, charge_id FROM payments p WHERE user_id = ? AND tier != ? AND created_at = (SELECT MAX(created_at) FROM payments WHERE user_id = p.user_id AND tier = p.tier)", u.id, tierKey);
  for (const old of lower.filter((x) => TIERS[x.tier] && TIERS[x.tier].rank < tier.rank)) {
    await api(env, "editUserStarSubscription", { user_id: u.id, telegram_payment_charge_id: old.charge_id, is_canceled: true });
  }

  const buttons = await accessButtons(env, c, u.id, tierKey);
  await api(env, "sendMessage", {
    chat_id: u.id, parse_mode: "HTML",
    text: `<b>Welcome to ${tier.name}, ${esc(u.first_name || "Titan")}!</b> ♛\n\nYou are in. Paid through ${new Date(until * 1000).toUTCString().slice(0, 16)}, renewing monthly.\n\n${buttons.length ? "Tap below to enter. Your link is personal: it only lets members in, and /subscription gives you a fresh one any time." : "Your access is being set up. The team will send your private link here shortly."}\n\nManage or cancel any time in Telegram Settings › My Stars. Payment help: /paysupport`,
    reply_markup: kb(...buttons, [cb("🤝 Invite a friend", "m:invite")]),
  });

  // Referral reward: the inviter gets bonus days the first time their friend pays.
  const firstEver = !(await db.first(env, "SELECT 1 AS x FROM payments WHERE user_id = ? AND charge_id != ?", u.id, p.telegram_payment_charge_id));
  const row = await db.first(env, "SELECT referred_by FROM users WHERE id = ?", u.id);
  if (row?.referred_by && firstEver) {
    const inviter = await db.first(env, "SELECT tier, sub_until, bonus_days FROM users WHERE id = ?", row.referred_by);
    if (inviter?.tier && accessUntil(inviter) + GRACE < now()) {
      // Their access already ended and the sweep is about to consume the old
      // bonus. Start the newly earned days from today instead of losing them.
      await db.run(env, "UPDATE users SET sub_until = ?, bonus_days = ? WHERE id = ?", now(), REFERRAL_BONUS_DAYS, row.referred_by);
    } else {
      await db.run(env, "UPDATE users SET bonus_days = bonus_days + ? WHERE id = ?", REFERRAL_BONUS_DAYS, row.referred_by);
    }
    await api(env, "sendMessage", { chat_id: row.referred_by, parse_mode: "HTML", text: `🎉 Someone you invited just joined <b>${tier.name}</b>. You earned <b>+${REFERRAL_BONUS_DAYS} days</b> of membership access. Thank you for growing the orbit! Tap /invite to see your stats.` });
  }
  for (const id of await adminIds(env, c)) {
    await api(env, "sendMessage", { chat_id: id, parse_mode: "HTML", text: `★ New <b>${tier.name}</b> member: ${mention(u)} (★${p.total_amount})${buttons.length ? "" : "\nNo members group linked yet, so send their access by hand (or run /setmembers in the private group)."}` });
  }
}
