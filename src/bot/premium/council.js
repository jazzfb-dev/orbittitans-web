// Council desk: priority research requests answered by the team, and partner deals.
import { adminIds, mention } from "../core.js";
import { answer, broadcast, cb, db, edit, esc, has, kb, membersAtLeast, need, now, say, url } from "./kit.js";

const HUB = cb("🏛 Hub", "hub");
const HOME = cb("‹ Back", "cd:home");
const MAX_OPEN = 3;
const STATUS = {
  open: { emoji: "🕓", label: "received" },
  progress: { emoji: "🔄", label: "in progress" },
  done: { emoji: "✅", label: "done" },
  declined: { emoji: "✖", label: "declined" },
};
const CODES = { p: "progress", d: "done", x: "declined" };
const FOOTER = "<i>Partner offers are not endorsements. Do your own research.</i>";

// The full text after the command, keeping line breaks (the router collapses whitespace).
const rest = (m, arg) => (m?.text ? m.text.trim().replace(/^\S+\s*/, "") : String(arg || "")).trim();

// Escapes and shortens so the escaped result stays under max characters.
function clip(raw, max) {
  let t = String(raw ?? "");
  const full = t;
  while (esc(t).length > max) t = t.slice(0, Math.max(0, Math.floor(t.length * 0.8) - 1));
  return esc(t) + (t === full ? "" : "…");
}

const openCount = (env, userId) =>
  db.first(env, "SELECT COUNT(*) AS n FROM council_requests WHERE user_id = ? AND status IN ('open','progress')", userId).then((r) => Number(r?.n || 0));
const getRequest = (env, id) => db.first(env, "SELECT * FROM council_requests WHERE id = ?", id);
const member = async (env, id) => (await db.first(env, "SELECT id, first_name FROM users WHERE id = ?", id)) || { id, first_name: "Titan" };

// ---- Requests -------------------------------------------------------------

async function request(ctx, chatId, arg, m) {
  const text = rest(m, arg);
  if (!text) {
    return say(ctx, chatId, `◆ <b>PRIORITY REQUEST</b>\n\nWrite /request followed by your topic and question, for example:\n<code>/request Tokenomics of a new L2: how risky is the unlock schedule?</code>\n\nThe desk aims to reply within 72 hours.`, kb([HOME, HUB]));
  }
  if (text.length < 10) return say(ctx, chatId, "That is a little short. Add a few words of context so the desk can help (10 characters or more).", kb([HOME]));
  if (text.length > 1000) return say(ctx, chatId, `That is ${text.length} characters. Please keep requests to 1,000 characters or fewer.`, kb([HOME]));
  if ((await openCount(ctx.env, ctx.user.id)) >= MAX_OPEN) {
    return say(ctx, chatId, `You have ${MAX_OPEN} open requests already. The desk will get to them soon, then you can send another. 🙏`, kb([cb("📋 My requests", "cd:m")], [HUB]));
  }
  const t = now();
  const r = await db.run(ctx.env, "INSERT INTO council_requests (user_id, text, status, created_at, updated_at) VALUES (?, ?, 'open', ?, ?)", ctx.user.id, text, t, t);
  const id = r?.meta?.last_row_id;
  await say(ctx, chatId, `✅ Request #${id} received. The desk aims to reply within 72 hours.`, kb([cb("📋 My requests", "cd:m")], [HUB]));
  const row = await getRequest(ctx.env, id);
  if (!row) return;
  const admins = await adminIds(ctx.env, ctx.c);
  for (const a of admins) await say(ctx, a, adminText(row, ctx.user), adminButtons(row));
}

function adminText(row, u) {
  const s = STATUS[row.status] || STATUS.open;
  return `◆ <b>COUNCIL REQUEST #${row.id}</b>\n\nFrom ${mention(u)} (<code>${Number(u.id)}</code>)\nStatus: ${s.emoji} ${s.label}\n\n${clip(row.text, 3000)}\n\nReply with:\n<code>/answer ${row.id} </code>`;
}

function adminButtons(row) {
  if (row.status === "done" || row.status === "declined") return kb();
  const btns = [];
  if (row.status === "open") btns.push(cb("▶ In progress", `cd:s:${row.id}:p`));
  btns.push(cb("✅ Done", `cd:s:${row.id}:d`), cb("✖ Decline", `cd:s:${row.id}:x`));
  return kb(btns);
}

const memberNote = (id, status) =>
  status === "progress" ? `🔄 Your request #${id} is now in progress. The desk is on it.`
    : status === "done" ? `✅ Your request #${id} is now marked done. Thank you for asking the desk.`
      : `✖ Your request #${id} was declined. It may fall outside what the desk covers. Feel free to send a new one with more detail.`;

async function setStatus(ctx, q, id, code) {
  if (!ctx.admin) return answer(ctx, q, { text: "Admins only.", show_alert: true });
  const status = CODES[code];
  const row = await getRequest(ctx.env, Number(id));
  if (!status || !row) return answer(ctx, q, { text: "That request was not found." });
  if (row.status === status) return answer(ctx, q, { text: `Already ${STATUS[status].label}.` });
  await db.run(ctx.env, "UPDATE council_requests SET status = ?, updated_at = ? WHERE id = ?", status, now(), row.id);
  const u = await member(ctx.env, row.user_id);
  const sent = await say(ctx, row.user_id, memberNote(row.id, status), kb([cb("📋 My requests", "cd:m")]));
  await answer(ctx, q, { text: sent ? `Marked ${STATUS[status].label}. Member told.` : `Marked ${STATUS[status].label}. Could not message the member.` });
  const updated = { ...row, status };
  return edit(ctx, q, adminText(updated, u), adminButtons(updated));
}

async function answerCmd(ctx, chatId, arg, m) {
  const match = rest(m, arg).match(/^#?(\d+)\s+([\s\S]+)$/);
  if (!match) return say(ctx, chatId, "Use: <code>/answer &lt;request id&gt; &lt;your answer&gt;</code>");
  const row = await getRequest(ctx.env, Number(match[1]));
  if (!row) return say(ctx, chatId, `Request #${esc(match[1])} was not found.`);
  const body = match[2].trim();
  if (esc(body).length > 3800) return say(ctx, chatId, "That answer is too long for one message. Please keep it under about 3,800 characters.");
  const sent = await say(ctx, row.user_id, `◆ <b>COUNCIL DESK</b> · Request #${row.id}\n\n${esc(body)}\n\n<i>Education only, not financial advice.</i>`, kb([cb("📋 My requests", "cd:m")], [HUB]));
  if (!sent) return say(ctx, chatId, `Could not deliver the answer to request #${row.id}. The member may have blocked the bot. Nothing was changed.`);
  await db.run(ctx.env, "UPDATE council_requests SET status = 'done', answer = ?, updated_at = ? WHERE id = ?", body, now(), row.id);
  return say(ctx, chatId, `Answer sent for request #${row.id}. Marked done. ✓`);
}

async function myRequestsView(ctx) {
  const rows = await db.all(ctx.env, "SELECT * FROM council_requests WHERE user_id = ? ORDER BY id DESC LIMIT 10", ctx.user.id);
  const list = rows.length
    ? rows.map((r) => `${STATUS[r.status]?.emoji || "•"} <b>#${r.id}</b> · ${STATUS[r.status]?.label || esc(r.status)}\n${clip(r.text, 120)}`).join("\n\n")
    : "No requests yet. Send your first with /request.";
  return { text: `◆ <b>MY REQUESTS</b>\n\n${list}`, markup: kb([cb("📝 New request", "cd:n")], [HOME, HUB]) };
}

async function requests(ctx, chatId, arg, m) {
  if (ctx.admin && !rest(m, arg)) {
    const rows = await db.all(ctx.env, "SELECT * FROM council_requests WHERE status IN ('open','progress') ORDER BY id ASC LIMIT 20");
    const users = new Map();
    for (const r of rows) if (!users.has(r.user_id)) users.set(r.user_id, await member(ctx.env, r.user_id));
    const list = rows.length
      ? rows.map((r) => `${STATUS[r.status].emoji} <b>#${r.id}</b> · ${mention(users.get(r.user_id))}\n${clip(r.text, 120)}`).join("\n\n")
      : "No open requests. All clear. ✨";
    return say(ctx, chatId, `◆ <b>OPEN COUNCIL REQUESTS</b>\n\n${list}\n\nReply with <code>/answer &lt;id&gt; &lt;text&gt;</code>. Use <code>/requests mine</code> for your own.`);
  }
  const v = await myRequestsView(ctx);
  return say(ctx, chatId, v.text, v.markup);
}

// ---- Partner deals --------------------------------------------------------

const activeDeals = (env) => db.all(env, "SELECT * FROM partner_deals WHERE active = 1 ORDER BY id DESC LIMIT 20");

async function dealsView(ctx) {
  const rows = await activeDeals(ctx.env);
  const list = rows.length ? rows.map((d) => `🎁 <b>${clip(d.title, 120)}</b>`).join("\n") : "No partner deals right now. New ones land here first.";
  return {
    text: `◆ <b>PARTNER DEALS</b>\n\n${list}\n\n${FOOTER}`,
    markup: kb(...rows.map((d) => [cb(`🎁 ${String(d.title).slice(0, 40)}`, `cd:v:${d.id}`)]), [HOME, HUB]),
  };
}

function dealView(ctx, d) {
  const code = d.code && has(ctx, "council") ? `\n\nCode: <code>${clip(d.code, 100)}</code>` : "";
  return {
    text: `◆ <b>PARTNER DEAL</b>\n\n<b>${clip(d.title, 200)}</b>\n\n${clip(d.details, 3000)}${code}\n\n${FOOTER}`,
    markup: kb(d.url ? [url("🔗 Open offer", d.url)] : [], [cb("‹ Deals", "cd:d"), HUB]),
  };
}

async function addDeal(ctx, chatId, arg, m) {
  const [title = "", details = "", link = "", code = ""] = rest(m, arg).split("|").map((s) => s.trim());
  if (!title || !details) return say(ctx, chatId, "Use: <code>/adddeal title | details | optional url | optional code</code>");
  if (title.length > 120 || details.length > 2000 || code.length > 64) return say(ctx, chatId, "Keep the title under 120 characters, details under 2,000 and the code under 64.");
  if (link && !/^https:\/\/[^\s]+$/i.test(link)) return say(ctx, chatId, "The url must start with https:// and contain no spaces.");
  const r = await db.run(ctx.env, "INSERT INTO partner_deals (title, details, url, code, active, created_at) VALUES (?, ?, ?, ?, 1, ?)", title, details, link || null, code || null, now());
  const id = r?.meta?.last_row_id;
  const members = await membersAtLeast(ctx.env, "council");
  const sent = await broadcast(ctx.env, members.map((x) => x.id), {
    parse_mode: "HTML",
    text: `🎁 <b>New partner deal</b>\n\n${clip(title, 120)}\n\nCouncil members see it first.`,
    reply_markup: kb([cb("View", `cd:v:${id}`)]),
  });
  return say(ctx, chatId, `Deal #${id} is live. Told ${sent} Council member${sent === 1 ? "" : "s"}. ✓\nEnd it with <code>/enddeal ${id}</code>.`);
}

async function endDeal(ctx, chatId, arg, m) {
  const id = Number(rest(m, arg).replace(/^#/, ""));
  if (!id) return say(ctx, chatId, "Use: <code>/enddeal &lt;deal id&gt;</code>");
  const r = await db.run(ctx.env, "UPDATE partner_deals SET active = 0 WHERE id = ? AND active = 1", id);
  return say(ctx, chatId, r?.meta?.changes ? `Deal #${id} has ended. ✓` : `No active deal #${id}.`);
}

// ---- Home -----------------------------------------------------------------

async function homeView(ctx) {
  const open = await openCount(ctx.env, ctx.user.id);
  const deals = Number((await db.first(ctx.env, "SELECT COUNT(*) AS n FROM partner_deals WHERE active = 1"))?.n || 0);
  return {
    text: `◆ <b>COUNCIL DESK</b>\n\nYour private line to the OrbitTitans research team.\n\n📝 Open requests: <b>${open}</b> of ${MAX_OPEN}\n🎁 Partner deals: <b>${deals}</b>`,
    markup: kb([cb("📝 New request", "cd:n"), cb("📋 My requests", "cd:m")], [cb("🎁 Partner deals", "cd:d")], [HUB]),
  };
}

const HOWTO = `◆ <b>NEW REQUEST</b>\n\nSend your topic and question in one message:\n<code>/request your topic and question</code>\n\nExample:\n<code>/request Is the new restaking protocol's audit history solid enough to watch?</code>\n\nUp to ${MAX_OPEN} open at a time. The desk aims to reply within 72 hours.`;

async function onCallback(ctx, q, parts) {
  const [action, a, b] = parts;
  if (action === "s") return setStatus(ctx, q, a, b);
  await answer(ctx, q);
  const chatId = q.message?.chat.id ?? q.from.id;
  if (!(await need(ctx, "council", chatId))) return null;
  let v;
  if (action === "home") v = await homeView(ctx);
  else if (action === "n") v = { text: HOWTO, markup: kb([HOME, HUB]) };
  else if (action === "m") v = await myRequestsView(ctx);
  else if (action === "d") v = await dealsView(ctx);
  else if (action === "v") {
    const d = await db.first(ctx.env, "SELECT * FROM partner_deals WHERE id = ? AND active = 1", Number(a));
    v = d ? dealView(ctx, d) : { text: "◆ <b>PARTNER DEAL</b>\n\nThis deal has ended. Take a look at what is live now.", markup: kb([cb("🎁 Partner deals", "cd:d"), HUB]) };
  } else v = await homeView(ctx);
  return q.message ? edit(ctx, q, v.text, v.markup) : say(ctx, chatId, v.text, v.markup);
}

export default {
  name: "council",
  hub: { label: "♛ Council desk", data: "cd:home", tier: "council" },
  commands: {
    request: { tier: "council", run: request },
    requests: { tier: "council", run: requests },
    deals: { tier: "council", run: async (ctx, chatId) => { const v = await dealsView(ctx); return say(ctx, chatId, v.text, v.markup); } },
  },
  adminCommands: { answer: answerCmd, adddeal: addDeal, enddeal: endDeal },
  callbacks: { prefix: "cd", run: onCallback },
};
