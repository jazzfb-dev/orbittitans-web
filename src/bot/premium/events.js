// Live events: AMAs (Scout), monthly strategy sessions (Pro), quarterly founder roundtables (Council).
// Admins create them in one line (UK time); members RSVP, send questions and get reminders.
import { activeTier, isAdmin, paidChats, t } from "../core.js";
import { answer, api, broadcast, cb, db, edit, esc, has, kb, membersAtLeast, need, now, say, TIERS, url } from "./kit.js";

export const KINDS = {
  ama: { name: "AMA", icon: "🎙", tier: "scout" },
  strategy: { name: "Strategy session", icon: "📈", tier: "pro" },
  roundtable: { name: "Founder roundtable", icon: "♛", tier: "council" },
};
const LIVE_FOR = 2 * 3600; // an event stays listed (as live) this long after it starts
const JOIN_WINDOW = 3600; // join link shows from an hour before the start
const MAX_QUESTION = 500;
const MAX_QUESTIONS_EACH = 5;
const USAGE = "Usage:\n<code>/event &lt;ama|strategy|roundtable&gt; &lt;YYYY-MM-DD HH:MM&gt; &lt;title&gt; | &lt;optional join link&gt;</code>\n\nTime is UK time. Example:\n<code>/event ama 2027-01-14 19:00 Ask the founders anything | https://t.me/+abc</code>";

// ---- UK time ----------------------------------------------------------------------------

const LONDON = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

// Minutes London is ahead of UTC at an instant: 0 in winter (GMT), 60 in summer (BST).
export function londonOffset(ms) {
  const p = Object.fromEntries(LONDON.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

// UK wall-clock time to a UTC timestamp in ms. Times in the spring-forward gap land an hour later.
export function ukToUtc(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ms = guess - londonOffset(guess) * 60000;
  const off = londonOffset(ms);
  if (guess - off * 60000 !== ms) ms = guess - off * 60000;
  return ms;
}

const UK_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const UK_SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const UK_CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const parts = (f, s) => Object.fromEntries(f.formatToParts(new Date(s * 1000)).map((x) => [x.type, x.value]));
export function ukWhen(s) {
  const p = parts(UK_FMT, s);
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute} UK`;
}
const ukShort = (s) => { const p = parts(UK_SHORT, s); return `${p.day} ${p.month} ${p.hour}:${p.minute}`; };
const ukClock = (s) => { const p = parts(UK_CLOCK, s); return `${p.hour}:${p.minute}`; };

// ---- parsing --------------------------------------------------------------------------

// Returns { kind, startsAt, title, link } or { error }.
export function parseEvent(arg, at = now()) {
  const m = /^(\w+)\s+(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})\s+(.+)$/s.exec(String(arg || "").trim());
  if (!m) return { error: "I could not read that." };
  const kind = m[1].toLowerCase();
  if (!KINDS[kind]) return { error: "The type must be ama, strategy or roundtable." };
  const [y, mo, d, h, mi] = m.slice(2, 7).map(Number);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (mo < 1 || mo > 12 || day.getUTCDate() !== d || day.getUTCMonth() !== mo - 1) return { error: "That date does not exist." };
  if (h > 23 || mi > 59) return { error: "That time does not exist." };
  const startsAt = Math.floor(ukToUtc(y, mo, d, h, mi) / 1000);
  if (startsAt <= at) return { error: "That time has already passed." };
  if (startsAt > at + 366 * 86400) return { error: "Keep events within the next year." };
  const [rawTitle, ...rest] = m[7].split("|");
  const title = rawTitle.trim();
  const link = rest.join("|").trim() || null;
  if (!title) return { error: "The event needs a title." };
  if (title.length > 120) return { error: "Keep the title under 120 characters." };
  if (link && !/^https?:\/\/[^\s"<>]+$/i.test(link)) return { error: "The join link must start with https://" };
  return { kind, startsAt, title, link, tier: KINDS[kind].tier };
}

// ---- data -----------------------------------------------------------------------------

const getEvent = (env, id) => (/^\d{1,9}$/.test(String(id)) ? db.first(env, "SELECT * FROM events WHERE id = ?", Number(id)) : null);
const rsvpCount = async (env, id) => Number((await db.first(env, "SELECT COUNT(*) AS n FROM event_rsvps WHERE event_id = ?", id))?.n || 0);
const isGoing = async (env, id, userId) => !!(await db.first(env, "SELECT 1 AS x FROM event_rsvps WHERE event_id = ? AND user_id = ?", id, userId));
const isOpen = (ev, at = now()) => ev && ev.status === "scheduled" && ev.starts_at + LIVE_FOR > at;
const label = (ev) => `${KINDS[ev.kind]?.icon || "🎙"} ${KINDS[ev.kind]?.name || "Live event"}`;
const tierName = (tier) => TIERS[tier]?.name || tier;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---- views ----------------------------------------------------------------------------

async function listView(ctx) {
  const at = now();
  const rows = await db.all(ctx.env, "SELECT * FROM events WHERE status = 'scheduled' AND starts_at > ? ORDER BY starts_at LIMIT 10", at - LIVE_FOR);
  if (!rows.length) {
    return {
      text: "◆ <b>LIVE EVENTS</b>\n\nNothing on the calendar right now. When the next AMA, strategy session or roundtable is set, you will get a DM first. 🎙",
      markup: kb([cb("🏛 Hub", "hub")]),
    };
  }
  const lines = rows.map((ev) => {
    const lock = has(ctx, ev.tier) ? "" : "🔒 ";
    const live = ev.starts_at <= at ? " · 🔴 live now" : "";
    return `${lock}${label(ev)} · <b>${esc(ev.title)}</b>\n    ${ukWhen(ev.starts_at)}${live}`;
  });
  const buttons = rows.map((ev) => [cb(`${has(ctx, ev.tier) ? "" : "🔒 "}${clip(ev.title, 28)} · ${ukShort(ev.starts_at)}`, `ev:e:${ev.id}`)]);
  return {
    text: `◆ <b>LIVE EVENTS</b>\n\nAMAs, strategy sessions and founder roundtables. Times are UK time.\n\n${lines.join("\n\n")}\n\nTap one for details and to RSVP.`,
    markup: kb(...buttons, [cb("🏛 Hub", "hub")]),
  };
}

async function detailView(ctx, ev) {
  const at = now();
  const open = has(ctx, ev.tier);
  const [count, going] = await Promise.all([rsvpCount(ctx.env, ev.id), isGoing(ctx.env, ev.id, ctx.user.id)]);
  const lines = [`◆ <b>${esc(ev.title)}</b>`, "", `${label(ev)} · ${tierName(ev.tier)} and above`, `🗓 ${ukWhen(ev.starts_at)}`];
  if (ev.status === "cancelled") lines.push("", "❌ This event was cancelled.");
  else if (ev.starts_at <= at) lines.push(ev.starts_at + LIVE_FOR > at ? "🔴 Live now" : "This event has ended.");
  lines.push(`👥 ${count} going`);
  const rows = [];
  if (!open) {
    lines.push("", `🔒 This one is for ${tierName(ev.tier)} members and above.`);
    rows.push([cb(`♛ See ${tierName(ev.tier)}`, `t:${ev.tier}`)]);
  } else if (isOpen(ev, at)) {
    lines.push(going ? "✅ You are going." : "Not RSVPed yet.");
    const joinable = ev.link && ev.starts_at - at <= JOIN_WINDOW;
    if (ev.link && !joinable) lines.push("", "The join link appears here an hour before the start.");
    if (joinable) rows.push([url("▶ Join now", ev.link)]);
    rows.push([cb(going ? "↩ Can't make it" : "✅ I'll be there", `ev:r:${ev.id}`), cb("❓ Ask a question", `ev:q:${ev.id}`)]);
  }
  rows.push([cb("‹ Back", "ev:home"), cb("🏛 Hub", "hub")]);
  return { text: lines.join("\n"), markup: kb(...rows) };
}

function inviteText(ev) {
  return `◆ <b>${esc(ev.title)}</b>\n\n${label(ev)} for ${tierName(ev.tier)} members and above.\n🗓 ${ukWhen(ev.starts_at)}\n\nTap below to save your seat. You can send a question in advance too. 🎙`;
}

// ---- admin ----------------------------------------------------------------------------

async function createEvent(ctx, chatId, arg) {
  const p = parseEvent(arg);
  if (p.error) return say(ctx, chatId, `${esc(p.error)}\n\n${USAGE}`);
  const { env, c } = ctx;
  const at = now();
  const res = await db.run(env,
    "INSERT INTO events (kind, title, starts_at, link, tier, status, created_at, remind_24_sent) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?)",
    p.kind, p.title, p.startsAt, p.link, p.tier, at, p.startsAt - at <= 24 * 3600 ? 1 : 0);
  const ev = await getEvent(env, res.meta.last_row_id);
  if (!ev) return say(ctx, chatId, "Could not save the event. Is the database connected?");

  const chats = await paidChats(env, c);
  // A roundtable is Council-only: without a linked Council chat it is
  // announced by DM only, never in the all-tiers members group.
  const target = ev.kind === "roundtable" ? chats.council : chats.members;
  let posted = false;
  if (target) {
    posted = !!(await api(env, "sendPhoto", {
      chat_id: target, photo: t.art(c, "live"), parse_mode: "HTML",
      caption: `◆ <b>NEW LIVE EVENT</b>\n\n${label(ev)}: <b>${esc(ev.title)}</b>\n🗓 ${ukWhen(ev.starts_at)}\n${tierName(ev.tier)} members and above. Tap to RSVP, reminders come by DM.`,
      reply_markup: kb([cb("✅ I'll be there", `ev:r:${ev.id}`)]),
    }));
  }
  const members = await membersAtLeast(env, ev.tier);
  const sent = await broadcast(env, members.map((r) => r.id), {
    text: inviteText(ev), parse_mode: "HTML", link_preview_options: { is_disabled: true },
    reply_markup: kb([cb("✅ I'll be there", `ev:r:${ev.id}`), cb("❓ Ask a question", `ev:q:${ev.id}`)], [cb("🏛 Hub", "hub")]),
  });
  const where = !target ? (ev.kind === "roundtable" ? "not posted (no Council chat linked yet, use /setcouncil in that group; Council members still got a DM)" : "not posted (link a members group with /setmembers)") : posted ? (target === chats.council && ev.kind === "roundtable" ? "posted in the Council chat" : "posted in the members group") : "could not post (is the bot an admin there?)";
  return say(ctx, chatId, [
    `✅ <b>Event #${ev.id} created</b>`, "",
    `${label(ev)}: <b>${esc(ev.title)}</b>`,
    `🗓 ${ukWhen(ev.starts_at)}`,
    `🔑 ${tierName(ev.tier)} and above`,
    `🔗 ${ev.link ? esc(ev.link) : "no join link"}`, "",
    `Announcement: ${where}.`,
    `DMs: ${sent} of ${members.length} members.`, "",
    `Questions: /questions ${ev.id} · Cancel: /cancelevent ${ev.id}`,
  ].join("\n"));
}

async function listQuestions(ctx, chatId, arg) {
  const ev = await getEvent(ctx.env, String(arg || "").trim());
  if (!ev) return say(ctx, chatId, "Usage: <code>/questions &lt;event id&gt;</code>");
  const rows = await db.all(ctx.env,
    "SELECT q.text, u.first_name FROM event_questions q LEFT JOIN users u ON u.id = q.user_id WHERE q.event_id = ? ORDER BY q.id", ev.id);
  const head = `◆ <b>QUESTIONS · ${esc(clip(ev.title, 80))}</b>\n\n`;
  if (!rows.length) return say(ctx, chatId, `${head}No questions yet.`);
  const chunks = [];
  let cur = head;
  rows.forEach((r, i) => {
    const line = `${i + 1}. <b>${esc(r.first_name || "Member")}</b>: ${esc(r.text)}\n\n`;
    if (cur.length + line.length > 3900) { chunks.push(cur); cur = ""; }
    cur += line;
  });
  chunks.push(cur);
  for (const text of chunks) await say(ctx, chatId, text.trim());
}

async function cancelEvent(ctx, chatId, arg) {
  const ev = await getEvent(ctx.env, String(arg || "").trim());
  if (!ev) return say(ctx, chatId, "Usage: <code>/cancelevent &lt;event id&gt;</code>");
  if (ev.status !== "scheduled") return say(ctx, chatId, `Event #${ev.id} is already ${esc(ev.status)}.`);
  const res = await db.run(ctx.env, "UPDATE events SET status = 'cancelled' WHERE id = ? AND status = 'scheduled'", ev.id);
  if (!res.meta.changes) return say(ctx, chatId, `Event #${ev.id} was already changed.`);
  const ids = (await db.all(ctx.env, "SELECT user_id FROM event_rsvps WHERE event_id = ?", ev.id)).map((r) => r.user_id);
  const sent = await broadcast(ctx.env, ids, {
    parse_mode: "HTML",
    text: `◆ <b>EVENT CANCELLED</b>\n\n<b>${esc(ev.title)}</b> (${ukWhen(ev.starts_at)}) will not go ahead. Sorry for the change, we will share the next date soon.`,
    reply_markup: kb([cb("🎙 Live events", "ev:home")]),
  });
  return say(ctx, chatId, `✅ Event #${ev.id} cancelled. Told ${sent} of ${ids.length} RSVPs.`);
}

// ---- member ---------------------------------------------------------------------------

async function ask(ctx, chatId, arg) {
  const m = /^(\d{1,9})\s+([\s\S]+)$/.exec(String(arg || "").trim());
  if (!m) return say(ctx, chatId, "Usage: <code>/ask &lt;event id&gt; &lt;your question&gt;</code>\n\nSee /events for event ids.");
  const ev = await getEvent(ctx.env, m[1]);
  if (!isOpen(ev)) return say(ctx, chatId, "That event is not open for questions. See /events for what is coming up.", kb([cb("🎙 Live events", "ev:home")]));
  if (!(await need(ctx, ev.tier, chatId))) return;
  const text = m[2].trim();
  if (text.length > MAX_QUESTION) return say(ctx, chatId, `Please keep it under ${MAX_QUESTION} characters (yours is ${text.length}).`);
  const mine = Number((await db.first(ctx.env, "SELECT COUNT(*) AS n FROM event_questions WHERE event_id = ? AND user_id = ?", ev.id, ctx.user.id))?.n || 0);
  if (mine >= MAX_QUESTIONS_EACH && !ctx.admin) return say(ctx, chatId, `You have sent ${MAX_QUESTIONS_EACH} questions for this one already. Thank you, the host will see them.`);
  await db.run(ctx.env, "INSERT INTO event_questions (event_id, user_id, text, created_at) VALUES (?, ?, ?, ?)", ev.id, ctx.user.id, text, now());
  return say(ctx, chatId, `✅ Question saved for <b>${esc(ev.title)}</b>. The host will see it before the session.`,
    kb([cb("‹ Event", `ev:e:${ev.id}`), cb("🏛 Hub", "hub")]));
}

async function onCallback(ctx, q, [action, id]) {
  const chatId = q.message?.chat.id ?? q.from.id;
  const inGroup = Number(chatId) !== Number(q.from.id);

  if (action === "home") {
    await answer(ctx, q);
    if (!(await need(ctx, "scout", chatId))) return;
    const v = await listView(ctx);
    return edit(ctx, q, v.text, v.markup);
  }

  const ev = await getEvent(ctx.env, id);
  if (!ev) return answer(ctx, q, { text: "That event no longer exists." });

  if (action === "e") {
    await answer(ctx, q);
    if (!(await need(ctx, "scout", chatId))) return;
    const v = await detailView(ctx, ev);
    return edit(ctx, q, v.text, v.markup);
  }

  if (action === "r" || action === "q") {
    if (!isOpen(ev)) return answer(ctx, q, { text: "This event is no longer open.", show_alert: true });
    if (!has(ctx, ev.tier)) {
      if (inGroup) return answer(ctx, q, { text: `🔒 This one is for ${tierName(ev.tier)} members and above.`, show_alert: true });
      await answer(ctx, q);
      return need(ctx, ev.tier, chatId);
    }
    if (action === "q") {
      const how = `Send /ask ${ev.id} followed by your question (up to ${MAX_QUESTION} characters).`;
      if (inGroup) return answer(ctx, q, { text: `Open @${ctx.c.bot} and ${how.charAt(0).toLowerCase()}${how.slice(1)}`, show_alert: true });
      await answer(ctx, q);
      return say(ctx, chatId, `❓ <b>Ask a question</b>\n\n${esc(how)}\n\nExample:\n<code>/ask ${ev.id} What is your view on stablecoin yields?</code>`,
        kb([cb("‹ Event", `ev:e:${ev.id}`), cb("🏛 Hub", "hub")]));
    }
    const going = await isGoing(ctx.env, ev.id, q.from.id);
    if (going) await db.run(ctx.env, "DELETE FROM event_rsvps WHERE event_id = ? AND user_id = ?", ev.id, q.from.id);
    else await db.run(ctx.env, "INSERT OR IGNORE INTO event_rsvps (event_id, user_id, created_at) VALUES (?, ?, ?)", ev.id, q.from.id, now());
    const count = await rsvpCount(ctx.env, ev.id);
    await answer(ctx, q, { text: going ? `No problem, RSVP removed. ${count} going.` : `You're in! ✅ ${count} going. We'll remind you by DM.` });
    if (inGroup) return null;
    const v = await detailView(ctx, ev);
    return edit(ctx, q, v.text, v.markup);
  }
  return answer(ctx, q);
}

// ---- reminders ------------------------------------------------------------------------

// Claims a reminder first (so two runs never both send), then DMs everyone who RSVPed.
// Only members who still hold the event's tier (or admins) get it, so a lapsed member never gets the join link.
async function remind(env, c, ev, column, text, markup) {
  const claim = await db.run(env, `UPDATE events SET ${column} = 1 WHERE id = ? AND ${column} = 0 AND status = 'scheduled'`, ev.id);
  if (!claim.meta.changes) return 0;
  const rows = await db.all(env, "SELECT r.user_id, u.tier, u.sub_until, u.bonus_days FROM event_rsvps r LEFT JOIN users u ON u.id = r.user_id WHERE r.event_id = ?", ev.id);
  const ids = [];
  for (const r of rows) {
    const tier = activeTier(r);
    if ((tier && TIERS[tier].rank >= TIERS[ev.tier].rank) || (await isAdmin(env, c, r.user_id).catch(() => false))) ids.push(r.user_id);
  }
  return broadcast(env, ids, { text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });
}

// Rules (the cron runs at :00): "tomorrow" fires in the day before the start
// and "starting soon" in the last hour, so a 19:00 event is reminded at
// 18:00 and a 19:30 event at 19:00. The windows are deliberately wider than
// one hour on the late side (the claim flags in remind() stop doubles), so
// a single missed hourly run delays a reminder instead of losing it.
async function hourly(env, c, date) {
  const at = Math.floor(date.getTime() / 1000);
  const out = { day: 0, soon: 0 };
  const day = await db.all(env, "SELECT * FROM events WHERE status = 'scheduled' AND remind_24_sent = 0 AND starts_at > ? AND starts_at <= ?", at + 2 * 3600, at + 24 * 3600);
  for (const ev of day) {
    out.day += await remind(env, c, ev, "remind_24_sent",
      `◆ <b>TOMORROW</b>\n\n${label(ev)}: <b>${esc(ev.title)}</b>\n🗓 ${ukWhen(ev.starts_at)}\n\nYou are on the list. Got a question? Send <code>/ask ${ev.id} your question</code>.`,
      kb([cb("Details", `ev:e:${ev.id}`)]));
  }
  const soon = await db.all(env, "SELECT * FROM events WHERE status = 'scheduled' AND remind_start_sent = 0 AND starts_at > ? AND starts_at <= ?", at - LIVE_FOR, at + 3600);
  for (const ev of soon) {
    const mins = Math.round((ev.starts_at - at) / 60);
    const when = mins > 0 ? `starts at ${ukClock(ev.starts_at)} UK, in about ${Math.max(1, mins)} minutes` : `started at ${ukClock(ev.starts_at)} UK and is live now`;
    out.soon += await remind(env, c, ev, "remind_start_sent",
      `◆ <b>STARTING SOON</b>\n\n${label(ev)}: <b>${esc(ev.title)}</b> ${when}.${ev.link ? "\n\nTap below to join." : "\n\nWe will share how to join in the members group."}`,
      kb(ev.link ? [url("▶ Join", ev.link)] : [], [cb("Details", `ev:e:${ev.id}`)]));
  }
  return out;
}

export default {
  name: "events",
  hub: { label: "🎙 Live events", data: "ev:home", tier: "scout" },
  commands: {
    events: {
      tier: "scout",
      run: async (ctx, chatId) => { const v = await listView(ctx); return say(ctx, chatId, v.text, v.markup); },
    },
    ask: { tier: "scout", run: ask },
  },
  adminCommands: { event: createEvent, questions: listQuestions, cancelevent: cancelEvent },
  callbacks: { prefix: "ev", run: onCallback },
  hourly,
};
