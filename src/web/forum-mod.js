// The Orbit moderation: report handling and the team's actions, shared by
// the website API and the bot (Approve / Remove / Mute buttons in Telegram).
import { adminIds, api, cb, esc, isAdmin, kb, now, url } from "../bot/core.js";
import { safeAll, safeFirst, safeRun } from "./layout.js";
import { excerpt, LIMITS } from "./forum-core.js";

export const MUTE_SECS = 7 * 86400;

// Keeps the thread row in step with its opening post.
async function syncThreadHidden(env, post) {
  if (post?.is_op) await safeRun(env, "UPDATE orbit_threads SET hidden = ? WHERE id = ?", post.hidden, post.thread_id);
}

async function reindex(env, postId) {
  await safeRun(env, "DELETE FROM orbit_search WHERE post_id = ?", postId);
  const p = await safeFirst(env, "SELECT p.id, p.body, p.is_op, p.hidden, t.title FROM orbit_posts p JOIN orbit_threads t ON t.id = p.thread_id WHERE p.id = ?", postId);
  if (p && !p.hidden) await safeRun(env, "INSERT INTO orbit_search (title, body, post_id) VALUES (?, ?, ?)", p.is_op ? p.title : "", p.body, p.id);
}
export { reindex };

// Sends the moderation queue item to every admin's DM with the bot.
export async function notifyTeam(env, c, post, why) {
  const ids = await adminIds(env, c).catch(() => []);
  if (!ids.length) return 0;
  const author = await safeFirst(env, "SELECT display_name FROM orbit_profiles WHERE user_id = ?", post.user_id);
  const reasons = await safeAll(env, "SELECT reason FROM orbit_reports WHERE post_id = ? ORDER BY created_at", post.id);
  const text = [
    `🛡 <b>The Orbit: post held for review</b>`,
    `${esc(why)}`,
    ``,
    `<b>${esc(author?.display_name || "Titan")}</b> wrote:`,
    `<blockquote>${esc(excerpt(post.body, 600))}</blockquote>`,
    reasons.length ? `Reports: ${esc(reasons.map((r) => r.reason).join(", "))}` : "",
  ].filter((l) => l !== "").join("\n");
  let sent = 0;
  for (const id of ids) {
    const r = await api(env, "sendMessage", {
      chat_id: id, parse_mode: "HTML", text,
      reply_markup: kb(
        [cb("✅ Approve", `fo:ok:${post.id}`), cb("🗑 Remove", `fo:rm:${post.id}`)],
        [cb("🔇 Mute 7 days", `fo:mu:${post.id}`)],
        [url("Open thread", `${c.site}/orbit/t/${post.thread_id}#p${post.id}`)],
      ),
    });
    if (r) sent++;
  }
  return sent;
}

// Records a report. Three different reporters hold the post (hidden = 1)
// until the team approves or removes it. Returns { ok, held, already }.
export async function report(env, c, viewerId, postId, reason) {
  const post = await safeFirst(env, "SELECT * FROM orbit_posts WHERE id = ?", postId);
  if (!post || post.hidden === 2) return { ok: false, error: "not_found" };
  if (post.user_id === viewerId) return { ok: false, error: "own_post" };
  const before = await safeFirst(env, "SELECT 1 AS x FROM orbit_reports WHERE post_id = ? AND user_id = ?", postId, viewerId);
  if (before) return { ok: true, already: true, held: post.hidden === 1 };
  await safeRun(env, "INSERT INTO orbit_reports (post_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)", postId, viewerId, reason, now());
  const n = Number((await safeFirst(env, "SELECT COUNT(*) AS n FROM orbit_reports WHERE post_id = ?", postId))?.n || 0);
  await safeRun(env, "UPDATE orbit_posts SET reports = ? WHERE id = ?", n, postId);
  let held = false;
  if (n >= LIMITS.reportsToHide && post.hidden === 0) {
    await safeRun(env, "UPDATE orbit_posts SET hidden = 1 WHERE id = ?", postId);
    const updated = { ...post, hidden: 1, reports: n };
    await syncThreadHidden(env, updated);
    await reindex(env, postId);
    await notifyTeam(env, c, updated, `${n} members reported this post, so it is hidden until you decide.`);
    held = true;
  } else if (n === 1 && /scam/i.test(reason)) {
    // One scam report is enough to tell the team, without hiding anything.
    await notifyTeam(env, c, { ...post, reports: n }, "A member reported this post as a scam. It is still visible.");
  }
  return { ok: true, held };
}

// Team actions. action: approve | remove | mute | pin | unpin | lock | unlock.
export async function moderate(env, c, actorId, action, { postId, threadId } = {}) {
  if (!(await isAdmin(env, c, actorId).catch(() => false))) return { ok: false, error: "team_only" };
  if (["approve", "remove", "mute"].includes(action)) {
    const post = await safeFirst(env, "SELECT * FROM orbit_posts WHERE id = ?", postId);
    if (!post) return { ok: false, error: "not_found" };
    if (action === "approve") {
      await safeRun(env, "UPDATE orbit_posts SET hidden = 0, reports = 0 WHERE id = ?", post.id);
      await safeRun(env, "DELETE FROM orbit_reports WHERE post_id = ?", post.id);
      await syncThreadHidden(env, { ...post, hidden: 0 });
    } else if (action === "remove") {
      await safeRun(env, "UPDATE orbit_posts SET hidden = 2 WHERE id = ?", post.id);
      await syncThreadHidden(env, { ...post, hidden: 2 });
    } else {
      if (await isAdmin(env, c, post.user_id).catch(() => false)) return { ok: false, error: "cannot_mute_team" };
      await safeRun(env, "UPDATE orbit_profiles SET muted_until = ? WHERE user_id = ?", now() + MUTE_SECS, post.user_id);
      await safeRun(env, "UPDATE orbit_posts SET hidden = 2 WHERE id = ?", post.id);
      await syncThreadHidden(env, { ...post, hidden: 2 });
    }
    await reindex(env, post.id);
    return { ok: true, threadId: post.thread_id };
  }
  const col = { pin: ["pinned", 1], unpin: ["pinned", 0], lock: ["locked", 1], unlock: ["locked", 0] }[action];
  if (!col || !threadId) return { ok: false, error: "bad_action" };
  await safeRun(env, `UPDATE orbit_threads SET ${col[0]} = ? WHERE id = ?`, col[1], threadId);
  return { ok: true, threadId };
}

// Bot side: fo:<ok|rm|mu>:<postId> buttons on the queue message.
export async function forumModCallback(env, c, q) {
  const answer = (text) => api(env, "answerCallbackQuery", { callback_query_id: q.id, text });
  const [, code, idStr] = String(q.data || "").split(":");
  const action = { ok: "approve", rm: "remove", mu: "mute" }[code];
  if (!action) return answer("Unknown action.");
  const r = await moderate(env, c, q.from.id, action, { postId: Number(idStr) });
  if (!r.ok) return answer(r.error === "team_only" ? "Admins only." : "That post no longer exists.");
  const done = { approve: "✅ Approved and visible again.", remove: "🗑 Removed.", mute: "🔇 Removed, and the author is muted for 7 days." }[action];
  await answer(done);
  if (q.message) {
    await api(env, "editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: kb([url("Open thread", `${c.site}/orbit/t/${r.threadId}`)]) });
    await api(env, "sendMessage", { chat_id: q.message.chat.id, text: `${done} (by ${q.from.first_name || "admin"})`, reply_to_message_id: q.message.message_id });
  }
}
