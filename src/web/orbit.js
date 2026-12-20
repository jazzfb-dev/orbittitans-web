// The Orbit forum (first cut): spaces, threads, replies, reactions,
// reports and moderation basics. No live chat in v1.
//
// Reading free spaces is public. Posting/replying/reacting/reporting needs
// a verified Telegram Mini App sign-in (x-telegram-init-data header, see
// src/web/auth.js); tier spaces gate on membership rank from the DB row,
// checked here on every request — the client is never trusted. Admins get
// rank 99 exactly as in members.js. Plain text only: bodies render as
// escaped paragraphs, user links are never clickable in v1.
//
// Coordinator wiring (not done here): route GET /orbit, /orbit/<space>,
// /orbit/thread/<id> and /api/orbit/* to handle(); add an "Orbit" nav entry;
// allow https://telegram.org in the CSP script-src (already in layout.js)
// and let Telegram frame these pages (frameAncestors below) for the Mini
// App; apply migrations/0010_forum.sql. Until the migration lands, lists
// render empty and POSTs answer 503.
import { memberFromRequest } from "./auth.js";
import {
  page, json, readJson, safeAll, safeFirst, rateLimit,
  esc, DISCLAIMER, NFA_SHORT,
} from "./layout.js";
import { config, isAdmin } from "../bot/core.js";

// Fixed space list. minRank is the membership rank needed to read/post:
// 0 = free (anyone reads, signed-in posts), 1 = Scout+, 3 = Council.
export const SPACES = [
  { slug: "start-here", name: "Start Here", desc: "New to OrbitTitans? Introduce yourself and get oriented.", minRank: 0 },
  { slug: "daily-spark", name: "Daily Spark", desc: "One idea, question or lesson from today's drop.", minRank: 0 },
  { slug: "academy-qa", name: "Academy Q&A", desc: "Stuck on a lesson? Ask here; mark the best answer.", minRank: 0 },
  { slug: "safety", name: "Safety", desc: "Scams, impersonators and wallet hygiene. Admins never DM first.", minRank: 0 },
  { slug: "research-talk", name: "Research Talk", desc: "Discuss research and risk. Education only, never a tip.", minRank: 0 },
  { slug: "wins-lessons", name: "Wins & Lessons", desc: "Share what worked and what it taught you.", minRank: 0 },
  { slug: "members-lounge", name: "Members Lounge", desc: "For Scout members and above.", minRank: 1 },
  { slug: "council", name: "Council", desc: "For Council members.", minRank: 3 },
];
const spaceBySlug = (slug) => SPACES.find((s) => s.slug === slug) || null;

// Pure access rule: may a viewer of this rank read this space at all?
// Anonymous viewers are rank 0. Unknown spaces are never accessible.
export function canAccess(space, rank) {
  const s = typeof space === "string" ? spaceBySlug(space) : space;
  return !!s && Number(rank || 0) >= s.minRank;
}

export const REACTIONS = {
  crown: "♛", fire: "🔥", idea: "💡", check: "✅", pray: "🙏",
};

const LINK_RE = /(https?:\/\/|www\.|t\.me\/|telegram\.me\/|\b[a-z0-9][a-z0-9-]*\.(com|io|xyz|net|org|me|app|finance|fun|vip|top|click|link)\b)/i;
export const hasLink = (text) => LINK_RE.test(String(text || ""));

// Pre-screen for shilling / scam patterns. Pure: returns
// { flagged, reject, reasons }. `reject` (seed-phrase solicitation) is
// refused outright and never stored; other hits are stored status='flagged'
// for an admin to approve or remove. This is a blunt net by design —
// education posts that trip it wait for review instead of going live.
export function screenPost(text) {
  const t = String(text || "");
  const reasons = [];
  const near = (a, b, gap = 60) =>
    new RegExp(`(?:${a})[\\s\\S]{0,${gap}}(?:${b})|(?:${b})[\\s\\S]{0,${gap}}(?:${a})`, "i").test(t);
  const link = hasLink(t);

  // Safety education ("never share your seed phrase") is not solicitation:
  // drop negated clauses before the seed-phrase check.
  const unnegated = t.replace(/\b(never|don't|do not|dont|not)\b[^.!?\n]{0,80}/gi, "");
  const nearSeed = (a, b) =>
    new RegExp(`(?:${a})[\\s\\S]{0,60}(?:${b})|(?:${b})[\\s\\S]{0,60}(?:${a})`, "i").test(unnegated);
  if (nearSeed("\\b(send|share|give|enter|type|input|dm|message|tell)\\b",
           "\\b(seed phrase|recovery phrase|mnemonic|private key|12 words|24 words)\\b")) {
    reasons.push("seed_phrase_solicitation");
  }
  const address = "\\b(0x[a-f0-9]{40}|bc1[a-z0-9]{20,}|[1-9A-HJ-NP-Za-km-z]{32,44})\\b";
  if (near("\\b(send|transfer|deposit|pay)\\b", `\\b(wallet|address)\\b|${address}`) ||
      near("\\b(send|deposit)\\b", address)) {
    reasons.push("wallet_solicitation");
  }
  if (/\bdm me\b/i.test(t) && (link || /\b(presale|airdrop|claim|whitelist)\b/i.test(t))) {
    reasons.push("dm_me_promo");
  }
  if (link && /\b(presale|airdrop|claim now|free mint)\b/i.test(t)) {
    reasons.push("presale_airdrop_link");
  }
  if (/\b(buy now|early entry|guaranteed (returns?|profits?|gains?)|risk[- ]free (profit|returns?)|double your money|1000?x|gem)\b/i.test(t)) {
    reasons.push("shilling");
  }
  return {
    flagged: reasons.length > 0,
    reject: reasons.includes("seed_phrase_solicitation"),
    reasons,
  };
}

// New accounts (no users row yet, or created <24h ago) can reply and react
// but cannot start threads or post links — the classic spam on-ramp.
export function isNewAccount(row, nowSecs = Math.floor(Date.now() / 1000)) {
  if (!row || !Number(row.created_at)) return true;
  return nowSecs - Number(row.created_at) < 86400;
}

// Pure visibility rule for one post/thread. viewer: { id, admin } or null.
export function isVisibleTo(post, viewer) {
  if (!post) return false;
  if (post.status === "live") return true;
  if (viewer?.admin) return true;
  if (post.status === "removed") return false;
  return !!viewer && Number(viewer.id) === Number(post.author_id);
}

export function validateThreadInput({ space, title, body } = {}) {
  if (!spaceBySlug(space)) return "Pick a space.";
  const t = String(title || "").trim();
  const b = String(body || "").trim();
  if (t.length < 5 || t.length > 120) return "Title must be 5–120 characters.";
  if (b.length < 1 || b.length > 4000) return "Post must be 1–4000 characters.";
  return null;
}
export function validateReplyInput({ body } = {}) {
  const b = String(body || "").trim();
  if (b.length < 1 || b.length > 4000) return "Reply must be 1–4000 characters.";
  return null;
}

const nowSecs = () => Math.floor(Date.now() / 1000);
const posInt = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const authorName = (user) =>
  String(user?.first_name || user?.username || "Titan").slice(0, 64) || "Titan";

// Resolves the caller plus admin flag (rank 99), or null when unsigned.
async function caller(request, env, c) {
  const member = await memberFromRequest(request, env);
  if (!member) return null;
  const admin = await isAdmin(env, c, member.user.id).catch(() => false);
  return { ...member, admin, rank: admin ? 99 : member.rank, id: member.user.id };
}
const viewerOf = (m) => (m ? { id: m.id, admin: m.admin } : null);

const unauthorized = () => json({
  error: "unauthorized",
  message: "Sign-in could not be verified. Open The Orbit from the OrbitTitans bot in Telegram (Mini App button) and try again.",
}, 401);
const notReady = () => json({
  error: "forum_not_ready",
  message: "The Orbit is not open yet. Try again soon.",
}, 503);

// True once migration 0010 has landed; POSTs 503 before that.
async function forumReady(env) {
  if (!env.DB) return false;
  try { await env.DB.prepare("SELECT 1 FROM forum_threads LIMIT 1").first(); return true; }
  catch { return false; }
}
async function insert(env, sql, ...args) {
  const r = await env.DB.prepare(sql).bind(...args).run();
  return Number(r?.meta?.last_row_id || 0);
}

// Threads in one space (or recent across free spaces when space is null),
// filtered to what this viewer may see. Reply + reaction counts attached.
async function listThreads(env, space, viewer, limit = 50) {
  const where = space ? "t.space = ?" : `t.space IN (${SPACES.filter((s) => s.minRank === 0).map(() => "?").join(",")})`;
  const args = space ? [space] : SPACES.filter((s) => s.minRank === 0).map((s) => s.slug);
  const rows = await safeAll(env,
    `SELECT t.*, (SELECT COUNT(*) FROM forum_posts p WHERE p.thread_id = t.id AND p.status = 'live') AS reply_count
     FROM forum_threads t WHERE ${where}
     ORDER BY t.pinned DESC, t.created_at DESC, t.id DESC LIMIT ${limit}`, ...args);
  const visible = rows.filter((r) => isVisibleTo(r, viewer));
  await attachReactions(env, "thread", visible, viewer);
  return visible;
}

async function attachReactions(env, kind, posts, viewer) {
  for (const p of posts) { p.reactions = {}; p.myReaction = null; }
  if (!posts.length) return posts;
  const ids = posts.map((p) => p.id);
  const rows = await safeAll(env,
    `SELECT post_id, reaction, COUNT(*) AS n FROM forum_reactions
     WHERE post_kind = ? AND post_id IN (${ids.map(() => "?").join(",")})
     GROUP BY post_id, reaction`, kind, ...ids);
  const byId = new Map(posts.map((p) => [p.id, p]));
  for (const r of rows) if (byId.has(r.post_id)) byId.get(r.post_id).reactions[r.reaction] = Number(r.n);
  if (viewer) {
    const mine = await safeAll(env,
      `SELECT post_id, reaction FROM forum_reactions
       WHERE post_kind = ? AND user_id = ? AND post_id IN (${ids.map(() => "?").join(",")})`,
      kind, viewer.id, ...ids);
    for (const r of mine) if (byId.has(r.post_id)) byId.get(r.post_id).myReaction = r.reaction;
  }
  return posts;
}

async function getThread(env, id) {
  return safeFirst(env, "SELECT * FROM forum_threads WHERE id = ?", id);
}
async function getPost(env, kind, id) {
  // Returns the post plus its space slug (via its thread for replies).
  if (kind === "thread") {
    const t = await getThread(env, id);
    return t ? { ...t, spaceSlug: t.space, threadId: t.id } : null;
  }
  const p = await safeFirst(env,
    `SELECT p.*, t.space AS spaceSlug, t.locked AS threadLocked, t.author_id AS threadAuthorId
     FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id WHERE p.id = ?`, id);
  return p ? { ...p, threadId: p.thread_id } : null;
}

const threadJson = (t) => ({
  id: t.id, space: t.space, authorId: t.author_id, authorName: t.author_name,
  title: t.title, body: t.body, status: t.status,
  pinned: !!t.pinned, locked: !!t.locked, bestReplyId: t.best_reply_id ?? null,
  replyCount: Number(t.reply_count || 0), reactions: t.reactions || {},
  myReaction: t.myReaction ?? null, createdAt: t.created_at,
});
const replyJson = (p, bestReplyId) => ({
  id: p.id, threadId: p.thread_id, authorId: p.author_id, authorName: p.author_name,
  body: p.body, status: p.status, best: Number(bestReplyId) === Number(p.id),
  reactions: p.reactions || {}, myReaction: p.myReaction ?? null, createdAt: p.created_at,
});

// ---- HTML rendering (everything user-supplied goes through esc) ----

const FRAME = "'self' https://web.telegram.org https://*.telegram.org";
const scripts = `<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script src="/orbit.js" defer></script>`;
const fmtDate = (secs) => (secs ? new Date(secs * 1000).toISOString().slice(0, 10) : "");

// Plain text only: escaped paragraphs, single newlines as <br>, no links.
const renderBody = (body) => String(body || "").split(/\n{2,}/)
  .map((para) => para.trim()).filter(Boolean)
  .map((para) => `<p>${esc(para).replace(/\n/g, "<br>")}</p>`).join("");

function reactionBar(kind, post) {
  const buttons = Object.entries(REACTIONS).map(([key, glyph]) => {
    const n = Number(post.reactions?.[key] || 0);
    const mine = post.myReaction === key ? ' aria-pressed="true"' : ' aria-pressed="false"';
    return `<button type="button" class="btn btn--ghost btn--sm" data-orbit-react data-kind="${kind}" data-id="${post.id}" data-reaction="${key}"${mine}>${glyph}${n ? ` ${n}` : ""}</button>`;
  }).join(" ");
  return `<p class="orbit-reactions">${buttons}
    <button type="button" class="btn btn--ghost btn--sm" data-orbit-report data-kind="${kind}" data-id="${post.id}">Report</button></p>`;
}

function statusBadge(post) {
  if (post.status === "flagged") return ` <span class="badge badge--amber">Held for review</span>`;
  if (post.status === "hidden") return ` <span class="badge badge--red">Hidden by reports</span>`;
  if (post.status === "removed") return ` <span class="badge badge--red">Removed</span>`;
  return "";
}

function threadCard(t) {
  const space = spaceBySlug(t.space);
  return `<article class="card">
    <h3>${t.pinned ? "📌 " : ""}<a href="/orbit/thread/${t.id}">${esc(t.title)}</a>${statusBadge(t)}${t.locked ? ` <span class="badge badge--grey">Locked</span>` : ""}</h3>
    <p class="muted">${esc(space ? space.name : t.space)} · ${esc(t.author_name)} · ${fmtDate(t.created_at)} · ${Number(t.reply_count || 0)} repl${Number(t.reply_count || 0) === 1 ? "y" : "ies"}</p>
    ${reactionBar("thread", t)}
  </article>`;
}

function signInNotice() {
  return `<div class="notice" id="orbit-signed-out">
    <p><strong>Reading is open. Posting needs Telegram.</strong> Open The Orbit
    from the OrbitTitans bot (Mini App button) to post, reply and react — no
    password, nothing to type. Admins never DM first; anyone offering help
    in DMs is a scam.</p>
  </div>`;
}

function orbitPage({ title, desc, path, body }) {
  const res = page({
    title, desc, path, frameAncestors: FRAME,
    body: `${body}\n  <p class="disclaimer">${esc(DISCLAIMER)}</p>\n${scripts}`,
  });
  // Forum content changes and can be moderated away; never let a shared
  // cache keep serving a removed thread (layout.js defaults to public).
  res.headers.set("cache-control", "no-store");
  return res;
}

async function indexPage(env, c) {
  const recent = await listThreads(env, null, null, 20);
  const cards = SPACES.map((s) => `<article class="card">
      <h3><a href="/orbit/${s.slug}">${esc(s.name)}</a>${s.minRank ? ` <span class="badge badge--grey">${s.minRank >= 3 ? "Council" : "Members"}</span>` : ""}</h3>
      <p>${esc(s.desc)}</p>
    </article>`).join("\n");
  const body = `
  <p class="eyebrow">♛ The Orbit</p>
  <h1>The Orbit forum</h1>
  <p>Ask, learn and share lessons with other Titans. Education only — no
  tips, no shilling, no links from new accounts. ${esc(NFA_SHORT)}.</p>
  <p id="orbit-status" role="status"></p>
  ${signInNotice()}
  <h2>Spaces</h2>
  ${cards}
  <h2>Recent threads</h2>
  <div id="orbit-recent">${recent.length ? recent.map(threadCard).join("\n") : "<p>No threads yet. Start the first one from Telegram.</p>"}</div>`;
  return orbitPage({ title: "The Orbit forum", desc: "The OrbitTitans community forum: ask, learn and share lessons. Education only.", path: "/orbit", body });
}

async function spacePage(env, c, space) {
  // Tier spaces render as a shell: membership is only known once the Mini
  // App sends initData, so orbit.js loads the list via the gated API.
  const locked = space.minRank > 0;
  const threads = locked ? [] : await listThreads(env, space.slug, null);
  const body = `
  <p class="eyebrow">♛ <a href="/orbit">The Orbit</a></p>
  <h1>${esc(space.name)}</h1>
  <p>${esc(space.desc)}</p>
  <p id="orbit-status" role="status"></p>
  ${signInNotice()}
  <form class="tool" id="orbit-new-thread" data-space="${space.slug}" hidden>
    <input type="text" id="orbit-title" maxlength="120" placeholder="Thread title (5–120 characters)" aria-label="Thread title" />
    <textarea id="orbit-body" maxlength="4000" rows="5" placeholder="Plain text. Education only — no tips, no shilling." aria-label="Thread body"></textarea>
    <button type="submit" class="btn btn--lime btn--sm">Start thread</button>
  </form>
  <div id="orbit-threads" data-space="${space.slug}"${locked ? ' data-locked="1"' : ""}>${
    locked ? "<p>This space is for members. Open it from Telegram to check your access.</p>"
    : threads.length ? threads.map(threadCard).join("\n") : "<p>No threads here yet.</p>"
  }</div>`;
  return orbitPage({ title: space.name, desc: space.desc, path: `/orbit/${space.slug}`, body });
}

async function threadPage(env, c, id) {
  const t = await getThread(env, id);
  const space = t ? spaceBySlug(t.space) : null;
  // Only live threads in free spaces render server-side. Tier, flagged,
  // hidden and removed threads render as a shell that orbit.js fills via
  // the gated API, so nothing leaks to anonymous readers or crawlers.
  if (!t || !space || space.minRank > 0 || t.status !== "live") {
    const body = `
  <p class="eyebrow">♛ <a href="/orbit">The Orbit</a></p>
  <h1>Thread</h1>
  <p id="orbit-status" role="status"></p>
  ${signInNotice()}
  <div id="orbit-thread" data-thread-id="${id}" data-locked="1"><p>Open this thread from Telegram to read it. Member spaces and held posts need sign-in.</p></div>`;
    return orbitPage({ title: "Thread", desc: "A thread in The Orbit, the OrbitTitans community forum. Education only.", path: `/orbit/thread/${id}`, body });
  }
  const replies = (await safeAll(env,
    "SELECT * FROM forum_posts WHERE thread_id = ? ORDER BY created_at ASC, id ASC LIMIT 200", id))
    .filter((p) => isVisibleTo(p, null));
  await attachReactions(env, "thread", [t], null);
  await attachReactions(env, "reply", replies, null);
  const replyHtml = replies.map((p) => `<article class="card" id="reply-${p.id}">
      <p class="muted">${esc(p.author_name)} · ${fmtDate(p.created_at)}${Number(t.best_reply_id) === Number(p.id) ? ` <span class="badge badge--green">Best answer</span>` : ""}</p>
      ${renderBody(p.body)}
      ${reactionBar("reply", p)}
      <p><button type="button" class="btn btn--ghost btn--sm" data-orbit-best data-thread-id="${t.id}" data-reply-id="${p.id}" data-author-id="${t.author_id}" hidden>Mark best answer</button></p>
    </article>`).join("\n");
  const body = `
  <p class="eyebrow">♛ <a href="/orbit">The Orbit</a> · <a href="/orbit/${space.slug}">${esc(space.name)}</a></p>
  <h1>${t.pinned ? "📌 " : ""}${esc(t.title)}</h1>
  <p class="muted">${esc(t.author_name)} · ${fmtDate(t.created_at)}${t.locked ? ` <span class="badge badge--grey">Locked</span>` : ""}</p>
  <p id="orbit-status" role="status"></p>
  ${signInNotice()}
  <article class="card">${renderBody(t.body)}${reactionBar("thread", t)}
    <p data-admin-only hidden>
      <button type="button" class="btn btn--ghost btn--sm" data-orbit-moderate data-kind="thread" data-id="${t.id}" data-action="${t.pinned ? "unpin" : "pin"}">${t.pinned ? "Unpin" : "Pin"}</button>
      <button type="button" class="btn btn--ghost btn--sm" data-orbit-moderate data-kind="thread" data-id="${t.id}" data-action="${t.locked ? "unlock" : "lock"}">${t.locked ? "Unlock" : "Lock"}</button>
      <button type="button" class="btn btn--ghost btn--sm" data-orbit-moderate data-kind="thread" data-id="${t.id}" data-action="remove">Remove</button>
    </p>
  </article>
  <h2>Replies</h2>
  <div id="orbit-replies">${replyHtml || "<p>No replies yet.</p>"}</div>
  ${t.locked ? "<p>This thread is locked.</p>" : `<form class="tool" id="orbit-reply" data-thread-id="${t.id}" hidden>
    <textarea id="orbit-reply-body" maxlength="4000" rows="4" placeholder="Plain text reply. Education only." aria-label="Reply"></textarea>
    <button type="submit" class="btn btn--lime btn--sm">Reply</button>
  </form>`}`;
  return orbitPage({ title: t.title, desc: `A thread in ${space.name} on The Orbit. Education only, not financial advice.`, path: `/orbit/thread/${id}`, body });
}

// ---- JSON APIs ----

async function apiSpaces(request, env, c) {
  const m = await caller(request, env, c);
  const rank = m ? m.rank : 0;
  return json({
    ok: true, signedIn: !!m, userId: m ? m.id : null,
    isAdmin: !!m?.admin, rank,
    newAccount: m ? isNewAccount(m.row) : true,
    spaces: SPACES.filter((s) => canAccess(s, rank))
      .map((s) => ({ slug: s.slug, name: s.name, desc: s.desc, minRank: s.minRank })),
    nfa: NFA_SHORT,
  });
}

async function apiThreads(request, env, c, url) {
  const slug = url.searchParams.get("space") || "";
  const space = spaceBySlug(slug);
  if (!space) return json({ error: "unknown_space", message: "Pick a space." }, 400);
  const m = await caller(request, env, c);
  if (!canAccess(space, m ? m.rank : 0)) {
    return json({ error: "members_only", message: "This space is for members. Open The Orbit from Telegram with an active membership.", nfa: NFA_SHORT }, 403);
  }
  const threads = await listThreads(env, slug, viewerOf(m));
  return json({ ok: true, space: slug, threads: threads.map(threadJson), nfa: NFA_SHORT });
}

async function apiThread(request, env, c, url) {
  const id = posInt(url.searchParams.get("id"));
  if (!id) return json({ error: "bad_id" }, 400);
  const m = await caller(request, env, c);
  const t = await getThread(env, id);
  const space = t ? spaceBySlug(t.space) : null;
  if (!t || !space) return json({ error: "not_found", message: "Thread not found." }, 404);
  if (!canAccess(space, m ? m.rank : 0)) {
    return json({ error: "members_only", message: "This space is for members.", nfa: NFA_SHORT }, 403);
  }
  if (!isVisibleTo(t, viewerOf(m))) return json({ error: "not_found", message: "Thread not found." }, 404);
  const replies = (await safeAll(env,
    "SELECT * FROM forum_posts WHERE thread_id = ? ORDER BY created_at ASC, id ASC LIMIT 200", id))
    .filter((p) => isVisibleTo(p, viewerOf(m)));
  await attachReactions(env, "thread", [t], viewerOf(m));
  await attachReactions(env, "reply", replies, viewerOf(m));
  t.reply_count = replies.filter((p) => p.status === "live").length;
  return json({
    ok: true, thread: threadJson(t),
    replies: replies.map((p) => replyJson(p, t.best_reply_id)), nfa: NFA_SHORT,
  });
}

// Shared gate for every POST: signed in + forum migrated.
async function postCaller(request, env, c) {
  const m = await caller(request, env, c);
  if (!m) return { error: unauthorized() };
  if (!(await forumReady(env))) return { error: notReady() };
  return { m };
}

async function apiCreateThread(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  const data = await readJson(request, 16384);
  if (!data) return json({ error: "bad_json" }, 400);
  const invalid = validateThreadInput(data);
  if (invalid) return json({ error: "invalid", message: invalid }, 400);
  const space = spaceBySlug(data.space);
  if (!canAccess(space, m.rank)) return json({ error: "members_only", message: "This space is for members." }, 403);
  if (!m.admin && isNewAccount(m.row)) {
    return json({ error: "new_account", message: "New accounts can reply and react straight away; starting threads opens after 24 hours in the community." }, 403);
  }
  const title = String(data.title).trim();
  const body = String(data.body).trim();
  const screen = screenPost(`${title}\n${body}`);
  if (screen.reject) {
    return json({ error: "rejected", message: "That looks like a request for a seed phrase or private key. Never share those — admins will never ask." }, 422);
  }
  if (!(await rateLimit(env, `orbit:threads:${m.id}`, 5, 86400))) {
    return json({ error: "rate_limited", message: "Thread limit reached (5 a day). Try again tomorrow." }, 429);
  }
  const status = screen.flagged ? "flagged" : "live";
  let id;
  try {
    id = await insert(env,
      "INSERT INTO forum_threads (space, author_id, author_name, title, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      space.slug, m.id, authorName(m.user), title, body, status, nowSecs());
  } catch { return notReady(); }
  return json({
    ok: true, id, status, flagged: screen.flagged,
    message: screen.flagged ? "Held for review: a moderator will check this before it goes live." : "Thread posted.",
    nfa: NFA_SHORT,
  }, 201);
}

async function apiCreateReply(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  const data = await readJson(request, 16384);
  if (!data) return json({ error: "bad_json" }, 400);
  const threadId = posInt(data.threadId);
  if (!threadId) return json({ error: "bad_id" }, 400);
  const invalid = validateReplyInput(data);
  if (invalid) return json({ error: "invalid", message: invalid }, 400);
  const t = await getThread(env, threadId);
  const space = t ? spaceBySlug(t.space) : null;
  if (!t || !space || !isVisibleTo(t, viewerOf(m))) return json({ error: "not_found", message: "Thread not found." }, 404);
  if (!canAccess(space, m.rank)) return json({ error: "members_only", message: "This space is for members." }, 403);
  if (t.locked && !m.admin) return json({ error: "locked", message: "This thread is locked." }, 403);
  const body = String(data.body).trim();
  if (!m.admin && isNewAccount(m.row) && hasLink(body)) {
    return json({ error: "new_account_link", message: "New accounts cannot post links for the first 24 hours." }, 403);
  }
  const screen = screenPost(body);
  if (screen.reject) {
    return json({ error: "rejected", message: "That looks like a request for a seed phrase or private key. Never share those — admins will never ask." }, 422);
  }
  if (!(await rateLimit(env, `orbit:replies:${m.id}`, 30, 86400))) {
    return json({ error: "rate_limited", message: "Reply limit reached (30 a day). Try again tomorrow." }, 429);
  }
  const status = screen.flagged ? "flagged" : "live";
  let id;
  try {
    id = await insert(env,
      "INSERT INTO forum_posts (thread_id, author_id, author_name, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      threadId, m.id, authorName(m.user), body, status, nowSecs());
  } catch { return notReady(); }
  return json({
    ok: true, id, threadId, status, flagged: screen.flagged,
    message: screen.flagged ? "Held for review: a moderator will check this before it goes live." : "Reply posted.",
    nfa: NFA_SHORT,
  }, 201);
}

// Loads a post and checks the caller may see it + access its space.
async function visiblePost(env, m, kind, id) {
  if (kind !== "thread" && kind !== "reply") return { error: json({ error: "bad_kind" }, 400) };
  const post = await getPost(env, kind, id);
  if (!post) return { error: json({ error: "not_found", message: "Post not found." }, 404) };
  if (!canAccess(post.spaceSlug, m.rank)) {
    return { error: json({ error: "members_only", message: "This space is for members." }, 403) };
  }
  if (!isVisibleTo(post, viewerOf(m))) return { error: json({ error: "not_found", message: "Post not found." }, 404) };
  return { post };
}

async function apiReact(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  const data = await readJson(request, 4096);
  if (!data) return json({ error: "bad_json" }, 400);
  const id = posInt(data.id);
  if (!id || !REACTIONS[data.reaction]) return json({ error: "invalid", message: "Pick a reaction." }, 400);
  const found = await visiblePost(env, m, data.kind, id);
  if (found.error) return found.error;
  const existing = await safeFirst(env,
    "SELECT reaction FROM forum_reactions WHERE post_kind = ? AND post_id = ? AND user_id = ?",
    data.kind, id, m.id);
  try {
    if (existing?.reaction === data.reaction) {
      await env.DB.prepare("DELETE FROM forum_reactions WHERE post_kind = ? AND post_id = ? AND user_id = ?")
        .bind(data.kind, id, m.id).run();
      return json({ ok: true, myReaction: null });
    }
    await env.DB.prepare(
      `INSERT INTO forum_reactions (post_kind, post_id, user_id, reaction) VALUES (?, ?, ?, ?)
       ON CONFLICT(post_kind, post_id, user_id) DO UPDATE SET reaction = excluded.reaction`,
    ).bind(data.kind, id, m.id, data.reaction).run();
  } catch { return notReady(); }
  return json({ ok: true, myReaction: data.reaction });
}

async function apiReport(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  const data = await readJson(request, 4096);
  if (!data) return json({ error: "bad_json" }, 400);
  const id = posInt(data.id);
  if (!id) return json({ error: "bad_id" }, 400);
  const reason = String(data.reason || "").trim().slice(0, 200) || null;
  const found = await visiblePost(env, m, data.kind, id);
  if (found.error) return found.error;
  if (Number(found.post.author_id) === m.id) {
    return json({ error: "own_post", message: "You cannot report your own post." }, 400);
  }
  const dup = await safeFirst(env,
    "SELECT id FROM forum_reports WHERE post_kind = ? AND post_id = ? AND reporter_id = ?",
    data.kind, id, m.id);
  if (dup) return json({ error: "already_reported", message: "You already reported this post." }, 409);
  if (!(await rateLimit(env, `orbit:reports:${m.id}`, 10, 86400))) {
    return json({ error: "rate_limited", message: "Report limit reached (10 a day)." }, 429);
  }
  try {
    await insert(env,
      "INSERT INTO forum_reports (post_kind, post_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)",
      data.kind, id, m.id, reason, nowSecs());
  } catch { return json({ error: "already_reported", message: "You already reported this post." }, 409); }
  const count = Number((await safeFirst(env,
    "SELECT COUNT(*) AS n FROM forum_reports WHERE post_kind = ? AND post_id = ?",
    data.kind, id))?.n || 0);
  let hidden = false;
  if (count >= 3 && (found.post.status === "live" || found.post.status === "flagged")) {
    const table = data.kind === "thread" ? "forum_threads" : "forum_posts";
    try { await env.DB.prepare(`UPDATE ${table} SET status = 'hidden' WHERE id = ?`).bind(id).run(); } catch { /* already counted */ }
    hidden = true;
  }
  return json({ ok: true, reports: count, hidden, message: "Thanks — moderators will take a look." });
}

async function apiBest(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  const data = await readJson(request, 4096);
  if (!data) return json({ error: "bad_json" }, 400);
  const threadId = posInt(data.threadId);
  if (!threadId) return json({ error: "bad_id" }, 400);
  const t = await getThread(env, threadId);
  const space = t ? spaceBySlug(t.space) : null;
  if (!t || !space || !isVisibleTo(t, viewerOf(m))) return json({ error: "not_found", message: "Thread not found." }, 404);
  if (!canAccess(space, m.rank)) return json({ error: "members_only", message: "This space is for members." }, 403);
  if (!m.admin && Number(t.author_id) !== m.id) {
    return json({ error: "forbidden", message: "Only the thread author or a moderator can mark the best answer." }, 403);
  }
  let replyId = null;
  if (data.replyId != null) {
    replyId = posInt(data.replyId);
    if (!replyId) return json({ error: "bad_id" }, 400);
    const reply = await safeFirst(env, "SELECT * FROM forum_posts WHERE id = ? AND thread_id = ?", replyId, threadId);
    if (!reply || reply.status !== "live") return json({ error: "not_found", message: "Reply not found." }, 404);
  }
  try {
    await env.DB.prepare("UPDATE forum_threads SET best_reply_id = ? WHERE id = ?").bind(replyId, threadId).run();
  } catch { return notReady(); }
  return json({ ok: true, threadId, bestReplyId: replyId });
}

async function apiModerate(request, env, c) {
  const { m, error } = await postCaller(request, env, c);
  if (error) return error;
  if (!m.admin) return json({ error: "forbidden", message: "Moderators only." }, 403);
  const data = await readJson(request, 4096);
  if (!data) return json({ error: "bad_json" }, 400);
  const id = posInt(data.id);
  const actions = ["pin", "unpin", "lock", "unlock", "remove", "approve"];
  if (!id || !actions.includes(data.action) || (data.kind !== "thread" && data.kind !== "reply")) {
    return json({ error: "invalid", message: "Unknown moderation action." }, 400);
  }
  if (data.kind === "reply" && ["pin", "unpin", "lock", "unlock"].includes(data.action)) {
    return json({ error: "invalid", message: "Only threads can be pinned or locked." }, 400);
  }
  const post = await getPost(env, data.kind, id);
  if (!post) return json({ error: "not_found", message: "Post not found." }, 404);
  const table = data.kind === "thread" ? "forum_threads" : "forum_posts";
  try {
    if (data.action === "pin" || data.action === "unpin") {
      await env.DB.prepare(`UPDATE ${table} SET pinned = ? WHERE id = ?`).bind(data.action === "pin" ? 1 : 0, id).run();
    } else if (data.action === "lock" || data.action === "unlock") {
      await env.DB.prepare(`UPDATE ${table} SET locked = ? WHERE id = ?`).bind(data.action === "lock" ? 1 : 0, id).run();
    } else if (data.action === "remove") {
      await env.DB.prepare(`UPDATE ${table} SET status = 'removed' WHERE id = ?`).bind(id).run();
    } else { // approve: back to live, report slate wiped so it is not instantly re-hidden
      await env.DB.prepare(`UPDATE ${table} SET status = 'live' WHERE id = ?`).bind(id).run();
      await env.DB.prepare("DELETE FROM forum_reports WHERE post_kind = ? AND post_id = ?").bind(data.kind, id).run();
    }
  } catch { return notReady(); }
  return json({ ok: true, kind: data.kind, id, action: data.action });
}

// Returns a Response for the forum routes, or null for anything else so
// the coordinator's router can fall through.
export async function handle(request, env, c, url) {
  const path = url.pathname;
  const isApi = path.startsWith("/api/orbit/");
  if (!isApi && path !== "/orbit" && !path.startsWith("/orbit/")) return null;
  const cfg = c || config(env);

  if (isApi) {
    if (request.method === "GET" && path === "/api/orbit/spaces") return apiSpaces(request, env, cfg);
    if (request.method === "GET" && path === "/api/orbit/threads") return apiThreads(request, env, cfg, url);
    if (request.method === "GET" && path === "/api/orbit/thread") return apiThread(request, env, cfg, url);
    if (request.method === "POST" && path === "/api/orbit/threads") return apiCreateThread(request, env, cfg);
    if (request.method === "POST" && path === "/api/orbit/replies") return apiCreateReply(request, env, cfg);
    if (request.method === "POST" && path === "/api/orbit/react") return apiReact(request, env, cfg);
    if (request.method === "POST" && path === "/api/orbit/report") return apiReport(request, env, cfg);
    if (request.method === "POST" && path === "/api/orbit/best") return apiBest(request, env, cfg);
    if (request.method === "POST" && path === "/api/orbit/moderate") return apiModerate(request, env, cfg);
    return json({ error: "not_found" }, 404);
  }

  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  if (path === "/orbit") return indexPage(env, cfg);
  const threadMatch = path.match(/^\/orbit\/thread\/(\d+)$/);
  if (threadMatch) return threadPage(env, cfg, Number(threadMatch[1]));
  const space = spaceBySlug(path.slice("/orbit/".length));
  if (space) return spacePage(env, cfg, space);
  return null;
}
