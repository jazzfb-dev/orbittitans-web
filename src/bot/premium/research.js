// Research Desk: admin desk notes for Pro+, an archive in DMs, and the Monday members briefing.
import { paidChats, t } from "../core.js";
import { londonTime } from "../content.js";
import { answer, api, broadcast, cb, db, edit, esc, kb, membersAtLeast, need, now, say, TIERS, url } from "./kit.js";

const NFA = "<i>Education only. Not financial advice.</i>";
const PER_PAGE = 5;
const TITLE_MAX = 120;

// Evergreen "week ahead" frameworks, used when no admin briefing is queued. Rotates weekly.
export const FRAMEWORKS = [
  { title: "Calendar check", items: ["Note the big macro dates this week (rates, inflation, jobs).", "Mark any token unlocks or upgrades on your watchlist.", "Decide now which days you will simply sit out."] },
  { title: "Risk check", items: ["Write down your largest position and why you still hold it.", "Confirm every position has a level where you would be wrong.", "Keep total risk at a size that lets you sleep well."] },
  { title: "Watchlist review", items: ["Trim the watchlist to the five names you know best.", "For each, one line: what would make it interesting?", "Remove anything you added on hype alone."] },
  { title: "Learning goal", items: ["Pick one concept to understand properly this week.", "Read one primary source: a docs page, a report, a whitepaper.", "Explain it in three sentences to a friend, or to yourself."] },
  { title: "Security sweep", items: ["Review wallet approvals and revoke what you no longer use.", "Check your seed phrase backup is where you think it is.", "Turn on 2FA anywhere it is still off."] },
  { title: "Journal reset", items: ["Reread last week's notes. What did you get right, and why?", "Name one habit that cost you, and one that paid.", "Set a single rule to follow all week."] },
  { title: "Narrative map", items: ["List the three themes the market is talking about most.", "For each, ask: what would prove it wrong?", "Notice which ones you are emotionally attached to."] },
  { title: "Patience plan", items: ["Write the exact setup you are waiting for, in one sentence.", "If it does not appear, doing nothing is a fine result.", "Block 20 minutes for review instead of watching charts all day."] },
];

const ymd = (s) => new Date(s * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

// Trims raw text so that, once escaped, it fits in `max` characters. Trimming before escaping
// means we never cut an HTML entity in half.
function fit(raw, max) {
  let s = String(raw || "");
  if (esc(s).length <= max) return esc(s);
  // An escaped char is at most 5 long, so dropping excess/5 chars per pass never cuts far too much.
  while (s.length && esc(s).length > max - 1) s = s.slice(0, s.length - Math.ceil((esc(s).length - max + 1) / 5));
  return `${esc(s.trimEnd())}…`;
}

// Text after the command, keeping line breaks (the router's `arg` collapses whitespace).
const rawArg = (m) => (m?.text || "").replace(/^\/\S+[ \t]*/, "").trim();

// A post on a banner: a photo when the caption fits, else a text message with the banner as a large preview.
async function publish(env, c, chat, banner, build, markup) {
  const caption = build(Infinity); // untrimmed, so long posts are never cut down to fit a photo
  const extra = markup ? { reply_markup: markup } : {};
  if (caption.length <= 1024) return api(env, "sendPhoto", { chat_id: chat, photo: t.art(c, banner), caption, parse_mode: "HTML", ...extra });
  return api(env, "sendMessage", {
    chat_id: chat, text: build(4096), parse_mode: "HTML", ...extra,
    link_preview_options: { url: t.art(c, banner), prefer_large_media: true, show_above_text: true },
  });
}

// Link to a message in a private supergroup (only members can open it).
const groupLink = (chat, msgId) => (String(chat).startsWith("-100") && msgId ? `https://t.me/c/${String(chat).slice(4)}/${msgId}` : null);

// Builds note/brief text; `body` gets whatever room is left under `max`.
function postText(header, title, body, max) {
  const top = `${header}\n\n${title ? `<b>${esc(title)}</b>\n\n` : ""}`;
  const tail = `\n\n${NFA}`;
  return top + fit(body, max - top.length - tail.length) + tail;
}

async function note(ctx, chatId, _arg, m) {
  const raw = rawArg(m);
  const nl = raw.indexOf("\n");
  const title = (nl < 0 ? raw : raw.slice(0, nl)).trim().slice(0, TITLE_MAX);
  const body = nl < 0 ? "" : raw.slice(nl + 1).trim();
  if (!title || !body) return say(ctx, chatId, "Use:\n<code>/note Title of the note\nThe body, on the next lines.</code>\n\nIt is saved to the research desk, posted to the members group and Pro members get a heads-up.");

  const { env, c } = ctx;
  const res = await db.run(env, "INSERT INTO research_notes (kind, title, body, tier, created_at) VALUES ('note', ?, ?, 'pro', ?)", title, body, now());
  const id = res.meta?.last_row_id;
  const { members } = await paidChats(env, c);
  let posted = null;
  if (members) {
    // The members group includes Scouts, so it gets a teaser; the full note stays Pro-only in the bot.
    const teaser = (max) => postText("◆ <b>RESEARCH DESK</b>", title, body, Math.min(max, 420)).replace(`\n\n${NFA}`, `\n\n🔒 The full note is for Pro members and above.\n\n${NFA}`);
    posted = await publish(env, c, members, "research", teaser, kb([url("📊 Read the full note", t.me(c, `note_${id}`))]));
    if (posted && id) await db.run(env, "UPDATE research_notes SET posted_message_id = ?, posted_at = ? WHERE id = ?", posted.message_id, now(), id);
  }
  const ids = (await membersAtLeast(env, "pro")).map((r) => r.id);
  const sent = id ? await broadcast(env, ids, {
    parse_mode: "HTML",
    text: `📊 <b>New on the research desk</b>\n\n${esc(title)}`,
    reply_markup: kb([cb("📊 Read it", `rs:n:${id}`)]),
  }) : 0;
  const group = !members ? "no (no members group linked yet, use /setmembers in the group)" : posted ? "yes" : "no (check the bot is an admin there)";
  return say(ctx, chatId, `✅ <b>Note #${id ?? "?"} saved</b>\n\n<b>${esc(title)}</b>\nPosted to members group: ${group}\nPro+ members notified: ${sent}`);
}

async function brief(ctx, chatId, _arg, m) {
  const body = rawArg(m);
  if (!body) return say(ctx, chatId, "Use:\n<code>/brief Your briefing for the week ahead</code>\n\nIt posts to the members group on Monday at 09:00 UK time. Sending a new one replaces the queued one.");
  const { env } = ctx;
  // One queued briefing at a time: a new /brief replaces the last unposted one.
  const old = await db.run(env, "DELETE FROM research_notes WHERE kind = 'brief' AND posted_at IS NULL");
  await db.run(env, "INSERT INTO research_notes (kind, title, body, tier, created_at) VALUES ('brief', 'Weekly members briefing', ?, 'scout', ?)", body, now());
  const replaced = old.meta?.changes ? " It replaces the one queued before." : "";
  return say(ctx, chatId, `✅ <b>Briefing queued</b>\n\nIt posts to the members group on Monday at 09:00 UK time, and Scout+ members get a pointer.${replaced}`);
}

// Evergreen framework for the week containing `day` (YYYY-MM-DD).
export function framework(day) {
  const week = Math.floor(Date.parse(`${day}T00:00:00Z`) / 604800000);
  return FRAMEWORKS[((week % FRAMEWORKS.length) + FRAMEWORKS.length) % FRAMEWORKS.length];
}

async function hourly(env, c, date) {
  const lt = londonTime(date);
  if (lt.dow !== 1 || lt.hour !== 9) return null;
  const { members } = await paidChats(env, c);
  if (!members) return { skipped: "no members group" };
  const slot = `${lt.day}:members-brief`;
  const claim = await db.run(env, "INSERT OR IGNORE INTO posts (slot, kind, created_at) VALUES (?, 'members-brief', ?)", slot, now());
  if (!claim.meta?.changes) return { skipped: "already posted" };

  const queued = await db.first(env, "SELECT * FROM research_notes WHERE kind = 'brief' AND posted_at IS NULL ORDER BY id DESC LIMIT 1");
  const fw = framework(lt.day);
  const body = queued ? queued.body : `This week's framework: ${fw.title}\n\n${fw.items.map((x) => `▫️ ${x}`).join("\n")}`;
  const header = "◆ <b>WEEKLY MEMBERS BRIEFING</b>";
  const msg = await publish(env, c, members, "monday", (max) => postText(header, null, body, max));
  if (!msg) {
    // Release the slot so a manual rerun this hour can try again.
    await db.run(env, "DELETE FROM posts WHERE slot = ?", slot);
    return { error: "members group post failed" };
  }
  await db.run(env, "UPDATE posts SET chat = ?, message_id = ?, title = ? WHERE slot = ?", String(members), msg.message_id, queued ? "Weekly members briefing" : fw.title, slot);
  if (queued) await db.run(env, "UPDATE research_notes SET posted_message_id = ?, posted_at = ? WHERE id = ?", msg.message_id, now(), queued.id);
  else await db.run(env, "INSERT INTO research_notes (kind, title, body, tier, created_at, posted_message_id, posted_at) VALUES ('brief', ?, ?, 'scout', ?, ?, ?)", fw.title, body, now(), msg.message_id, now());

  const link = groupLink(members, msg.message_id);
  const ids = (await membersAtLeast(env, "scout")).map((r) => r.id);
  const sent = await broadcast(env, ids, {
    parse_mode: "HTML",
    text: "📅 This week's <b>members briefing</b> is up in the members group. Have a calm, focused week.",
    reply_markup: kb(link ? [url("📅 Open the briefing", link)] : [], [cb("🏛 Hub", "hub")]),
  });
  return { ok: true, kind: queued ? "brief" : "framework", notified: sent };
}

// Edits the tapped message when the text fits; long text on a photo message goes out as a new message.
function show(ctx, q, text, markup) {
  const isPhoto = q.message && (q.message.photo || q.message.caption !== undefined);
  if (!q.message || (isPhoto && text.length > 1024)) return say(ctx, q.message?.chat.id ?? q.from.id, text, markup);
  return edit(ctx, q, text, markup);
}

// Tier keys a rank may read. Notes carry their own minimum tier, so the
// archive and note view filter on it as well as the Pro gate: a future
// Council-only note must not leak to Pro members through either path.
const tiersForRank = (rank) => Object.entries(TIERS).filter(([, t]) => t.rank <= rank).map(([k]) => k);

async function archive(env, page, rank) {
  const tiers = tiersForRank(rank);
  const inTiers = `tier IN (${tiers.map(() => "?").join(",")})`;
  const total = Number((await db.first(env, `SELECT COUNT(*) AS n FROM research_notes WHERE kind = 'note' AND ${inTiers}`, ...tiers))?.n || 0);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  page = Math.min(Math.max(0, page | 0), pages - 1);
  const rows = await db.all(env, `SELECT id, title, created_at FROM research_notes WHERE kind = 'note' AND ${inTiers} ORDER BY id DESC LIMIT ? OFFSET ?`, ...tiers, PER_PAGE, page * PER_PAGE);
  const intro = "◆ <b>RESEARCH DESK</b>\n\n";
  if (!rows.length) {
    return { text: `${intro}No desk notes yet. The first one lands here soon, and you will get a heads-up when it does. ✨`, markup: kb([cb("🏛 Hub", "hub")]) };
  }
  const list = rows.map((r) => `▫️ <b>${esc(r.title)}</b>  <i>${ymd(r.created_at)}</i>`).join("\n");
  const nav = [];
  if (page > 0) nav.push(cb("‹", `rs:p:${page - 1}`));
  if (pages > 1) nav.push(cb(`${page + 1} / ${pages}`, `rs:p:${page}`));
  if (page < pages - 1) nav.push(cb("›", `rs:p:${page + 1}`));
  const label = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
  return {
    text: `${intro}Desk notes, newest first. Tap one to read it in full.\n\n${list}`,
    markup: kb(...rows.map((r) => [cb(`📄 ${label(r.title)}`, `rs:n:${r.id}`)]), nav, [cb("🏛 Hub", "hub")]),
  };
}

async function noteView(env, id, rank) {
  const r = await db.first(env, "SELECT * FROM research_notes WHERE id = ? AND kind = 'note'", id);
  if (r && !(TIERS[r.tier] && TIERS[r.tier].rank <= rank)) {
    return { text: "That note is for a higher membership tier.", markup: kb([cb("‹ Archive", "rs:p:0"), cb("🏛 Hub", "hub")]) };
  }
  const back = kb([cb("‹ Archive", "rs:p:0"), cb("🏛 Hub", "hub")]);
  if (!r) return { text: "That note is no longer on the desk.", markup: back };
  const header = `◆ <b>RESEARCH DESK</b>  <i>${ymd(r.created_at)}</i>`;
  return { text: postText(header, r.title, r.body, 4096), markup: back };
}

export default {
  name: "research",
  hub: { label: "📊 Research desk", data: "rs:home", tier: "pro" },
  commands: {
    research: {
      tier: "pro",
      run: async (ctx, chatId, arg) => {
        const id = Number(String(arg || "").trim());
        const v = Number.isInteger(id) && id > 0 ? await noteView(ctx.env, id, ctx.rank) : await archive(ctx.env, 0, ctx.rank);
        return say(ctx, chatId, v.text, v.markup);
      },
    },
  },
  adminCommands: { note, brief },
  callbacks: {
    prefix: "rs",
    run: async (ctx, q, [action, value]) => {
      await answer(ctx, q);
      const chatId = q.message?.chat.id ?? q.from.id;
      if (!(await need(ctx, "pro", chatId))) return;
      const v = action === "n" ? await noteView(ctx.env, Number(value), ctx.rank) : await archive(ctx.env, action === "p" ? Number(value) : 0, ctx.rank);
      return show(ctx, q, v.text, v.markup);
    },
  },
  hourly,
};
