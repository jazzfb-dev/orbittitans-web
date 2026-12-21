// The Orbit: OrbitTitans community forum.
//
//   /orbit                 spaces, latest threads, search
//   /orbit/s/<space>       a space: threads, new thread form, live chat panel
//   /orbit/t/<id>          a thread and its replies
//   /orbit/u/<id>          a profile: tier badge, helpful score, threads
//   /orbit/search?q=       full text search
//   /orbit/login           Telegram login (OIDC) on the website
//   /api/orbit/*           JSON API used by public/orbit.js
//   /api/orbit/chat/<sp>   live chat WebSocket (Durable Object per space)
//
// Every page body is rendered here, per viewer, from one set of functions.
// Inside Telegram the Mini App has no cookie, so public/orbit.js asks
// /api/orbit/frag for the same body with initData and swaps it in.
// All user text is escaped, and Markdown goes through renderMarkdown.
// No coin tipping, no buy links, no wallets: by design.
import { TIERS, activeTier, adminIds, botToken, now } from "../bot/core.js";
import { page, json, readJson, rateLimit, safeAll, safeFirst, safeRun, esc, NFA_SHORT } from "./layout.js";
import {
  SPACES, SPACE, REACTIONS, REACTION, HELPFUL_KINDS, BEST_ANSWER_POINTS, LIMITS, RATE,
  canRead, canStartThread, isNewMember, cleanTags, hasLink, prescreen, renderMarkdown, excerpt, ftsQuery,
} from "./forum-core.js";
import { loginCallback, loginRedirect, logout, mintChatTicket, oidcEnabled, safeNext, sameOrigin, viewer, viewerFromChatTicket } from "./forum-auth.js";
import { moderate, reindex, report } from "./forum-mod.js";

const PAGE_SIZE = 30;
const REPORT_REASONS = ["Scam or phishing", "Spam", "Harassment", "Shilling or financial promotion", "Off topic"];

// ---- small helpers --------------------------------------------------------------

const ago = (secs) => {
  const d = Math.max(0, now() - Number(secs || 0));
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}d`;
  return new Date(secs * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const time = (secs) => `<time datetime="${new Date(Number(secs) * 1000).toISOString()}">${ago(secs)}</time>`;

function tierBadge(tier, team) {
  if (team) return `<span class="badge badge--green orb-tier">Team</span>`;
  if (tier && TIERS[tier]) return `<span class="badge badge--green orb-tier">${esc(TIERS[tier].name)}</span>`;
  return "";
}

// Author info for a set of user ids: display name, tier, team flag.
async function authors(env, c, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const marks = uniq.map(() => "?").join(",");
  const rows = await safeAll(env,
    `SELECT u.id, u.tier, u.sub_until, u.bonus_days, f.display_name, f.helpful FROM users u
     LEFT JOIN orbit_profiles f ON f.user_id = u.id WHERE u.id IN (${marks})`, ...uniq);
  const team = new Set(await adminIds(env, c).catch(() => []));
  const out = {};
  for (const r of rows) out[r.id] = { id: r.id, name: r.display_name || "Titan", tier: activeTier(r), team: team.has(Number(r.id)), helpful: Number(r.helpful || 0) };
  for (const id of uniq) out[id] ||= { id, name: "Titan", tier: null, team: team.has(Number(id)), helpful: 0 };
  return out;
}

const who = (a) => `<a class="orb-author" href="/orbit/u/${a.id}">${esc(a.name)}</a>${tierBadge(a.tier, a.team)}`;

function signInBox(v, c, env, next) {
  if (v) {
    return `<div class="orb-me" data-signed-in="1"><span>Signed in as <a href="/orbit/u/${v.id}"><strong>${esc(v.name)}</strong></a></span>${tierBadge(v.tier, v.team)}${v.via === "web" ? ` <button type="button" class="btn btn--ghost btn--sm" data-orb-logout>Sign out</button>` : ""}</div>`;
  }
  const login = oidcEnabled(env)
    ? `<a class="btn btn--lime btn--sm" href="/orbit/login?next=${encodeURIComponent(next)}" data-orb-login>Log in with Telegram</a>`
    : "";
  return `<div class="orb-me" data-signed-in="0">${login}<a class="btn btn--ghost btn--sm" href="https://t.me/${esc(c.bot)}?start=orbit" target="_blank" rel="noopener">Open in Telegram</a><span class="muted">Read freely. Sign in with Telegram to post.</span></div>`;
}

const rulesCard = `<details class="card orb-rules"><summary><strong>House rules</strong> · keep it kind, keep it public, keep it safe</summary>
<ul>
  <li>Be kind. Disagree with ideas, never with people.</li>
  <li>Help happens in public. Nobody from OrbitTitans will DM you first, and "DM me" posts are blocked.</li>
  <li>No wallet addresses, seed phrases, presale, airdrop or "claim" links. Use the <a href="/scanner">Scanner</a> to check a token.</li>
  <li>Education only. No price calls, no "buy this", no paid promotion. ${esc(NFA_SHORT)}.</li>
  <li>New accounts can reply straight away and start threads and post links after 24 hours.</li>
  <li>See something wrong? Tap Report. Three reports hide a post until the team checks it.</li>
</ul></details>`;

// ---- page bodies ------------------------------------------------------------------

async function homeBody(env, c, v, url) {
  const rank = v?.rank ?? 0;
  const visible = SPACES.filter((s) => canRead(s, rank)).map((s) => s.key);
  const counts = Object.fromEntries((await safeAll(env, "SELECT space, COUNT(*) AS n, MAX(last_at) AS last FROM orbit_threads WHERE hidden = 0 GROUP BY space")).map((r) => [r.space, r]));
  const spaces = SPACES.map((s) => {
    const open = canRead(s, rank);
    const n = counts[s.key]?.n || 0;
    return `<a class="card orb-space${open ? "" : " orb-space--locked"}" href="/orbit/s/${s.key}">
      <span class="orb-space__icon" aria-hidden="true">${s.icon}</span>
      <span class="orb-space__text"><strong>${esc(s.name)}</strong>${open ? "" : ` <span class="badge badge--grey">${s.rank >= 3 ? "Council" : "Members"}</span>`}<span class="muted">${esc(s.desc)}</span></span>
      <span class="orb-space__meta muted">${open ? `${n} thread${n === 1 ? "" : "s"}${counts[s.key]?.last ? ` · ${ago(counts[s.key].last)}` : ""}` : "Members only"}</span>
    </a>`;
  }).join("");
  const marks = visible.map(() => "?").join(",");
  const latest = visible.length ? await safeAll(env,
    `SELECT * FROM orbit_threads WHERE hidden = 0 AND space IN (${marks}) ORDER BY last_at DESC LIMIT 12`, ...visible) : [];
  const who_ = await authors(env, c, latest.map((t) => t.user_id));
  const login = url.searchParams.get("login");
  const loginMsg = login ? `<p class="notice" role="status">${login === "cancelled" ? "Telegram login was cancelled." : "Telegram login didn't finish. Please try again."}</p>` : "";
  return {
    title: "The Orbit · community forum",
    desc: "The OrbitTitans community: ask questions, share lessons and stay safe in Web3. Sign in with Telegram.",
    html: `<p class="eyebrow">Community</p>
<h1>The Orbit</h1>
<p class="lede">Ask anything, share what you learn, and help each other stay safe. Lite, fast and Telegram-native.</p>
${loginMsg}
${signInBox(v, c, env, "/orbit")}
<form class="search-row" action="/orbit/search" method="get" role="search"><label class="sr-only" for="orb-q">Search the forum</label><input id="orb-q" type="search" name="q" placeholder="Search threads and replies" maxlength="80" /></form>
${rulesCard}
<h2>Spaces</h2>
<div class="orb-spaces">${spaces}</div>
<h2>Latest</h2>
${latest.length ? `<ul class="orb-list">${latest.map((t) => threadRow(t, who_[t.user_id], true)).join("")}</ul>` : `<p class="muted">No threads yet. Be the first to say hello in <a href="/orbit/s/start-here">Start Here</a>.</p>`}`,
  };
}

function threadRow(t, a, showSpace = false) {
  const s = SPACE[t.space];
  const tags = String(t.tags || "").split(",").filter(Boolean).map((x) => `<span class="orb-tag">#${esc(x)}</span>`).join("");
  return `<li class="orb-row">
    <a class="orb-row__title" href="/orbit/t/${t.id}">${t.pinned ? `<span class="orb-pin" title="Pinned">📌</span> ` : ""}${t.locked ? `<span title="Locked">🔒</span> ` : ""}${esc(t.title)}</a>
    <span class="orb-row__meta muted">${showSpace && s ? `${s.icon} ${esc(s.name)} · ` : ""}${a ? esc(a.name) : "Titan"} · ${t.replies} repl${t.replies === 1 ? "y" : "ies"} · ${time(t.last_at)}${t.best_post_id ? ` · <span class="orb-solved">✅ answered</span>` : ""}</span>
    ${tags ? `<span class="orb-tags">${tags}</span>` : ""}
  </li>`;
}

function lockedBody(space, v, c, env, path) {
  return {
    status: v ? 403 : 401,
    title: `${space.name} · The Orbit`,
    desc: space.desc,
    html: `<p class="eyebrow"><a href="/orbit">The Orbit</a></p><h1>${space.icon} ${esc(space.name)}</h1>
<div class="card"><p>${esc(space.desc)} ${v ? `Your account doesn't include it yet.` : `Sign in with Telegram to check your membership.`}</p>
<p><a class="btn btn--lime btn--sm" href="https://t.me/${esc(c.bot)}?start=members" target="_blank" rel="noopener">See memberships in the bot</a></p></div>
${signInBox(v, c, env, path)}`,
  };
}

async function spaceBody(env, c, v, key, url) {
  const space = SPACE[key];
  if (!space) return null;
  const rank = v?.rank ?? 0;
  const path = `/orbit/s/${key}`;
  if (!canRead(space, rank)) return lockedBody(space, v, c, env, path);
  const pageNo = Math.max(1, Math.min(50, Number(url.searchParams.get("page")) || 1));
  const tag = cleanTags(url.searchParams.get("tag") || "")[0] || "";
  const args = [key];
  let where = "space = ? AND hidden = 0";
  if (tag) { where += " AND (',' || tags || ',') LIKE ?"; args.push(`%,${tag},%`); }
  const rows = await safeAll(env, `SELECT * FROM orbit_threads WHERE ${where} ORDER BY pinned DESC, last_at DESC LIMIT ? OFFSET ?`, ...args, PAGE_SIZE + 1, (pageNo - 1) * PAGE_SIZE);
  const more = rows.length > PAGE_SIZE;
  const list = rows.slice(0, PAGE_SIZE);
  const a = await authors(env, c, list.map((t) => t.user_id));
  const nowS = now();
  let composer = "";
  if (!v) composer = "";
  else if (!canStartThread(space, rank)) composer = `<p class="muted">Only the team starts threads here. Reply to any thread below.</p>`;
  else if (isNewMember(v.profile, rank, nowS)) composer = `<p class="muted">New here? Welcome. You can reply to threads straight away and start your own after your first 24 hours.</p>`;
  else if (Number(v.profile?.muted_until || 0) > nowS) composer = `<p class="notice">You are muted until ${new Date(v.profile.muted_until * 1000).toLocaleString("en-GB")}.</p>`;
  else composer = `<details class="card orb-compose"><summary class="btn btn--lime btn--sm">New thread</summary>
<form data-orb-form="thread" data-space="${key}" class="orb-form">
  <label>Title <input name="title" required minlength="${LIMITS.titleMin}" maxlength="${LIMITS.titleMax}" autocomplete="off" /></label>
  <label>Post <textarea name="body" required minlength="${LIMITS.bodyMin}" maxlength="${LIMITS.bodyMax}" rows="6" placeholder="Markdown works: **bold**, *italic*, \`code\`, > quote, - list"></textarea></label>
  <label>Tags <input name="tags" placeholder="up to 3, comma separated" maxlength="70" autocomplete="off" /></label>
  <label class="orb-file">Image (optional) <input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif" /></label>
  <p class="orb-form__msg" role="status" aria-live="polite"></p>
  <button class="btn btn--lime btn--sm" type="submit">Post thread</button>
</form></details>`;
  const pager = (more || pageNo > 1) ? `<nav class="orb-pager" aria-label="Pages">${pageNo > 1 ? `<a href="?page=${pageNo - 1}${tag ? `&tag=${tag}` : ""}">← Newer</a>` : ""}${more ? `<a href="?page=${pageNo + 1}${tag ? `&tag=${tag}` : ""}">Older →</a>` : ""}</nav>` : "";
  return {
    title: `${space.name} · The Orbit`,
    desc: space.desc,
    html: `<p class="eyebrow"><a href="/orbit">The Orbit</a></p>
<h1>${space.icon} ${esc(space.name)}</h1>
<p class="lede">${esc(space.desc)}</p>
${signInBox(v, c, env, path)}
${composer}
<section class="card orb-chat" data-orb-chat="${key}">
  <div class="orb-chat__head"><strong>Live chat</strong> <span class="muted" data-orb-online></span><button type="button" class="btn btn--ghost btn--sm" data-orb-chat-toggle aria-expanded="false">Open</button></div>
  <div class="orb-chat__body" hidden>
    <ol class="orb-chat__log" aria-live="polite" aria-label="Live chat messages"></ol>
    ${v ? `<form class="orb-chat__form" data-orb-chat-form><label class="sr-only" for="chat-${key}">Message</label><input id="chat-${key}" name="text" maxlength="${LIMITS.chatMax}" autocomplete="off" placeholder="Say something kind" /><button class="btn btn--lime btn--sm" type="submit">Send</button></form>` : `<p class="muted">Sign in with Telegram to chat.</p>`}
  </div>
</section>
${tag ? `<p>Showing <span class="orb-tag">#${esc(tag)}</span> · <a href="${path}">clear</a></p>` : ""}
${list.length ? `<ul class="orb-list">${list.map((t) => threadRow(t, a[t.user_id])).join("")}</ul>` : `<p class="muted">No threads here yet.</p>`}
${pager}`,
  };
}

function reactionBar(post, counts, mine, canReact) {
  return `<div class="orb-react" role="group" aria-label="Reactions">${REACTIONS.map((r) => {
    const n = counts[r.key] || 0;
    const on = mine.has(r.key);
    return `<button type="button" class="orb-react__btn${on ? " is-on" : ""}" data-orb-react="${r.key}" data-post="${post.id}" aria-pressed="${on}" title="${r.label}"${canReact ? "" : " disabled"}><span aria-hidden="true">${r.emoji}</span><span class="sr-only">${r.label}</span> <span data-n>${n || ""}</span></button>`;
  }).join("")}</div>`;
}

// Images in members-only spaces get a short-lived signed URL, so they load
// inside the Mini App (no cookie) without being public.
async function imgSig(env, id, exp) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`orbit-img:${botToken(env) || "dev"}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}:${exp}`)));
  return [...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function imgSrc(env, id, gated) {
  if (!gated) return `/api/orbit/img/${id}`;
  const exp = (Math.floor(now() / 3600) + 2) * 3600; // stable for an hour, so browsers can cache
  return `/api/orbit/img/${id}?e=${exp}&amp;k=${await imgSig(env, id, exp)}`;
}

function postCard(post, a, thread, v, counts, mine, img) {
  const isTeam = !!v?.team;
  const held = post.hidden === 1, removed = post.hidden === 2;
  if ((held || removed) && !isTeam && v?.id !== post.user_id) {
    return `<article class="card orb-post orb-post--hidden" id="p${post.id}"><p class="muted">${removed ? "This post was removed by the team." : "This post is hidden while the team reviews reports."}</p></article>`;
  }
  const best = thread.best_post_id === post.id;
  const canBest = v && !post.is_op && (isTeam || v.id === thread.user_id) && !thread.locked;
  const actions = [];
  if (v && !post.is_op && !thread.locked) actions.push(`<button type="button" class="orb-link" data-orb-quote="${post.id}">Reply</button>`);
  if (canBest) actions.push(`<button type="button" class="orb-link" data-orb-best="${post.id}" data-thread="${thread.id}">${best ? "Unmark best answer" : "Best answer"}</button>`);
  if (v && v.id !== post.user_id) actions.push(`<button type="button" class="orb-link" data-orb-report="${post.id}">Report</button>`);
  if (v && v.id === post.user_id && !removed) actions.push(`<button type="button" class="orb-link" data-orb-delete="${post.id}">Delete</button>`);
  if (isTeam) {
    if (held || removed) actions.push(`<button type="button" class="orb-link" data-orb-mod="approve" data-post="${post.id}">Approve</button>`);
    if (!removed) actions.push(`<button type="button" class="orb-link" data-orb-mod="remove" data-post="${post.id}">Remove</button>`);
    actions.push(`<button type="button" class="orb-link" data-orb-mod="mute" data-post="${post.id}">Mute 7d</button>`);
  }
  return `<article class="card orb-post${best ? " orb-post--best" : ""}" id="p${post.id}">
  <header class="orb-post__head">${who(a)} <span class="muted">· ${time(post.created_at)}${post.edited_at ? " · edited" : ""}</span>${best ? ` <span class="badge badge--green">✅ Best answer</span>` : ""}${held ? ` <span class="badge badge--amber">Held for review</span>` : ""}${removed ? ` <span class="badge badge--red">Removed</span>` : ""}</header>
  <div class="orb-md">${renderMarkdown(post.body)}</div>
  ${post.image_id && img ? `<img class="orb-img" src="${img}" alt="Image attached by ${esc(a.name)}" loading="lazy" decoding="async" />` : ""}
  ${reactionBar(post, counts, mine, !!v && v.id !== post.user_id && !removed)}
  ${actions.length ? `<div class="orb-actions">${actions.join(" · ")}</div>` : ""}
</article>`;
}

async function threadBody(env, c, v, id) {
  const thread = await safeFirst(env, "SELECT * FROM orbit_threads WHERE id = ?", id);
  if (!thread) return null;
  const space = SPACE[thread.space];
  const rank = v?.rank ?? 0;
  if (!canRead(space, rank)) return lockedBody(space, v, c, env, `/orbit/t/${id}`);
  if (thread.hidden && !v?.team && v?.id !== thread.user_id) return null; // held/removed threads: no title or replies via direct link
  const posts = await safeAll(env, "SELECT * FROM orbit_posts WHERE thread_id = ? ORDER BY id LIMIT 500", id);
  const ids = posts.map((p) => p.id);
  const marks = ids.map(() => "?").join(",");
  const reacts = ids.length ? await safeAll(env, `SELECT post_id, kind, COUNT(*) AS n FROM orbit_reactions WHERE post_id IN (${marks}) GROUP BY post_id, kind`, ...ids) : [];
  const mineRows = v && ids.length ? await safeAll(env, `SELECT post_id, kind FROM orbit_reactions WHERE user_id = ? AND post_id IN (${marks})`, v.id, ...ids) : [];
  const counts = {}, mine = {};
  for (const r of reacts) (counts[r.post_id] ||= {})[r.kind] = r.n;
  for (const r of mineRows) (mine[r.post_id] ||= new Set()).add(r.kind);
  const a = await authors(env, c, posts.map((p) => p.user_id));
  const op = posts.find((p) => p.is_op);
  const nowS = now();
  const muted = v && Number(v.profile?.muted_until || 0) > nowS;
  const replyForm = !v ? `<div class="card"><p>Sign in with Telegram to reply.</p>${signInBox(null, c, env, `/orbit/t/${id}`)}</div>`
    : thread.locked ? `<p class="notice">This thread is locked.</p>`
    : muted ? `<p class="notice">You are muted until ${new Date(v.profile.muted_until * 1000).toLocaleString("en-GB")}.</p>`
    : `<form data-orb-form="reply" data-thread="${id}" class="card orb-form" id="reply">
  <label>Your reply <textarea name="body" required minlength="${LIMITS.bodyMin}" maxlength="${LIMITS.bodyMax}" rows="4" placeholder="Be helpful and kind. Markdown works."></textarea></label>
  ${isNewMember(v.profile, rank, nowS) ? `<p class="muted">New accounts can post links after their first 24 hours.</p>` : `<label class="orb-file">Image (optional) <input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif" /></label>`}
  <p class="orb-form__msg" role="status" aria-live="polite"></p>
  <button class="btn btn--lime btn--sm" type="submit">Reply</button>
</form>`;
  const teamBar = v?.team ? `<div class="orb-actions orb-teambar">Team: <button type="button" class="orb-link" data-orb-mod="${thread.pinned ? "unpin" : "pin"}" data-thread="${id}">${thread.pinned ? "Unpin" : "Pin"}</button> · <button type="button" class="orb-link" data-orb-mod="${thread.locked ? "unlock" : "lock"}" data-thread="${id}">${thread.locked ? "Unlock" : "Lock"}</button></div>` : "";
  const tags = String(thread.tags || "").split(",").filter(Boolean).map((x) => `<a class="orb-tag" href="/orbit/s/${thread.space}?tag=${encodeURIComponent(x)}">#${esc(x)}</a>`).join("");
  const shareUrl = `${c.site}/orbit/t/${id}`;
  const publicSpace = space.rank === 0;
  return {
    title: `${thread.title} · The Orbit`,
    desc: publicSpace && op ? excerpt(op.body, 160) : `A thread in ${space.name} on The Orbit, the OrbitTitans community.`,
    ogType: "article",
    noindex: !publicSpace,
    html: `<p class="eyebrow"><a href="/orbit">The Orbit</a> › <a href="/orbit/s/${space.key}">${space.icon} ${esc(space.name)}</a></p>
<h1 class="orb-title">${thread.pinned ? "📌 " : ""}${thread.locked ? "🔒 " : ""}${esc(thread.title)}</h1>
${tags ? `<p class="orb-tags">${tags}</p>` : ""}
${teamBar}
${(await Promise.all(posts.map(async (p) => postCard(p, a[p.user_id], thread, v, counts[p.id] || {}, mine[p.id] || new Set(), p.image_id ? await imgSrc(env, p.image_id, space.rank > 0) : null)))).join("\n")}
${publicSpace ? `<p class="orb-share"><a class="btn btn--ghost btn--sm" href="https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(thread.title)}" target="_blank" rel="noopener" data-orb-share data-url="${esc(shareUrl)}" data-title="${esc(thread.title)}">Share thread</a></p>` : ""}
${replyForm}
<dialog class="orb-dialog" id="orb-report-dialog"><form method="dialog" data-orb-report-form>
  <h2>Report this post</h2><p class="muted">Reports are private. Three reports hide a post until the team checks it.</p>
  ${REPORT_REASONS.map((r, i) => `<label class="orb-radio"><input type="radio" name="reason" value="${esc(r)}"${i === 0 ? " checked" : ""} /> ${esc(r)}</label>`).join("")}
  <div class="orb-dialog__btns"><button class="btn btn--ghost btn--sm" value="cancel" type="submit">Cancel</button><button class="btn btn--lime btn--sm" value="send" type="submit">Report</button></div>
</form></dialog>`,
  };
}

async function profileBody(env, c, v, id) {
  const prof = await safeFirst(env, "SELECT * FROM orbit_profiles WHERE user_id = ?", id);
  if (!prof) return null;
  const a = (await authors(env, c, [id]))[id];
  const rank = v?.rank ?? 0;
  const visible = SPACES.filter((s) => canRead(s, rank)).map((s) => s.key);
  const marks = visible.map(() => "?").join(",");
  const threads = await safeAll(env, `SELECT * FROM orbit_threads WHERE user_id = ? AND hidden = 0 AND space IN (${marks}) ORDER BY created_at DESC LIMIT 20`, id, ...visible);
  const stats = visible.length ? await safeFirst(env, `SELECT COUNT(*) AS posts FROM orbit_posts p JOIN orbit_threads t ON t.id = p.thread_id WHERE p.user_id = ? AND p.hidden = 0 AND t.hidden = 0 AND t.space IN (${marks})`, id, ...visible) : null;
  const best = visible.length ? await safeFirst(env, `SELECT COUNT(*) AS n FROM orbit_threads t JOIN orbit_posts p ON p.id = t.best_post_id WHERE p.user_id = ? AND t.hidden = 0 AND t.space IN (${marks})`, id, ...visible) : null;
  return {
    title: `${a.name} · The Orbit`,
    desc: `${a.name} on The Orbit, the OrbitTitans community.`,
    noindex: true,
    html: `<p class="eyebrow"><a href="/orbit">The Orbit</a></p>
<h1>${esc(a.name)} ${tierBadge(a.tier, a.team)}</h1>
<div class="orb-stats">
  <div class="card"><strong>${a.helpful}</strong><span class="muted">helpful</span></div>
  <div class="card"><strong>${Number(best?.n || 0)}</strong><span class="muted">best answers</span></div>
  <div class="card"><strong>${Number(stats?.posts || 0)}</strong><span class="muted">posts</span></div>
  <div class="card"><strong>${new Date(prof.joined_at * 1000).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</strong><span class="muted">joined</span></div>
</div>
<h2>Threads</h2>
${threads.length ? `<ul class="orb-list">${threads.map((t) => threadRow(t, a, true)).join("")}</ul>` : `<p class="muted">No threads yet.</p>`}`,
  };
}

async function searchBody(env, c, v, url) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const fts = ftsQuery(q);
  const rank = v?.rank ?? 0;
  const visible = SPACES.filter((s) => canRead(s, rank)).map((s) => s.key);
  let rows = [];
  if (fts && visible.length) {
    rows = await safeAll(env,
      `SELECT p.id AS post_id, p.body, p.is_op, t.id, t.title, t.space, t.replies, t.last_at, t.user_id, t.tags, t.pinned, t.locked, t.best_post_id
       FROM orbit_search s JOIN orbit_posts p ON p.id = s.post_id JOIN orbit_threads t ON t.id = p.thread_id
       WHERE orbit_search MATCH ? AND p.hidden = 0 AND t.hidden = 0 AND t.space IN (${visible.map(() => "?").join(",")})
       ORDER BY bm25(orbit_search) LIMIT 30`, fts, ...visible);
  }
  const seen = new Set();
  const results = rows.filter((r) => (seen.has(r.id) ? false : seen.add(r.id)));
  return {
    title: q ? `Search: ${q} · The Orbit` : "Search · The Orbit",
    desc: "Search The Orbit, the OrbitTitans community forum.",
    noindex: true,
    html: `<p class="eyebrow"><a href="/orbit">The Orbit</a></p>
<h1>Search</h1>
<form class="search-row" action="/orbit/search" method="get" role="search"><label class="sr-only" for="orb-q">Search the forum</label><input id="orb-q" type="search" name="q" value="${esc(q)}" maxlength="80" placeholder="Search threads and replies" /></form>
${!q ? "" : results.length ? `<p class="muted">${results.length} result${results.length === 1 ? "" : "s"}</p><ul class="orb-list">${results.map((r) => `<li class="orb-row"><a class="orb-row__title" href="/orbit/t/${r.id}${r.is_op ? "" : `#p${r.post_id}`}">${esc(r.title)}</a><span class="muted">${esc(excerpt(r.body, 160))}</span><span class="orb-row__meta muted">${SPACE[r.space]?.icon || ""} ${esc(SPACE[r.space]?.name || "")} · ${time(r.last_at)}</span></li>`).join("")}</ul>` : `<p class="muted">Nothing found for "${esc(q)}".</p>`}`,
  };
}

// Renders the body for a forum path. Returns null for "not found".
export async function bodyFor(env, c, v, url) {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  let m;
  if (p === "/orbit") return homeBody(env, c, v, url);
  if (p === "/orbit/search") return searchBody(env, c, v, url);
  if ((m = p.match(/^\/orbit\/s\/([a-z-]{2,30})$/))) return spaceBody(env, c, v, m[1], url);
  if ((m = p.match(/^\/orbit\/t\/(\d{1,10})$/))) return threadBody(env, c, v, Number(m[1]));
  if ((m = p.match(/^\/orbit\/u\/(\d{1,15})$/))) return profileBody(env, c, v, Number(m[1]));
  return null;
}

const notFoundBody = { status: 404, title: "Not found · The Orbit", desc: "This page isn't in The Orbit.", noindex: true, html: `<p class="eyebrow"><a href="/orbit">The Orbit</a></p><h1>Not found</h1><p>That thread or page doesn't exist, or it was removed.</p><p><a class="btn btn--lime btn--sm" href="/orbit">Back to The Orbit</a></p>` };

function orbitPage(b, url) {
  const res = page({
    title: b.title.replace(/ · OrbitTitans$/, ""),
    desc: b.desc,
    path: url.pathname,
    body: `<div id="orbit-main" data-path="${esc(url.pathname + url.search)}">${b.html}</div>
<script src="https://telegram.org/js/telegram-web-app.js"></script>`,
    script: "/orbit.js",
    ogType: b.ogType || "website",
    frameAncestors: "'self' https://web.telegram.org https://*.telegram.org",
    imgSrc: "'self' data: blob:",
  });
  const headers = new Headers(res.headers);
  // Pages are personalised per viewer (cookie), so never share a cached copy.
  headers.set("cache-control", "private, no-store");
  headers.set("cross-origin-opener-policy", "same-origin-allow-popups");
  if (b.noindex) headers.set("x-robots-tag", "noindex");
  return new Response(res.body, { status: b.status || 200, headers });
}

// ---- API ----------------------------------------------------------------------------

const err = (error, message, status = 400) => json({ ok: false, error, message }, status);
const needSignIn = () => err("unauthorized", "Sign in with Telegram to do that.", 401);
const slow = () => err("rate_limited", "Slow down a little and try again in a moment.", 429);

async function guard(request, env, c, url) {
  if (!sameOrigin(request, url)) return { res: err("forbidden", "Bad request origin.", 403) };
  const v = await viewer(request, env, c);
  if (!v) return { res: needSignIn() };
  if (Number(v.profile?.muted_until || 0) > now()) return { res: err("muted", "You are muted for now. You can still read everything.", 403), v };
  return { v };
}

// Checks text before it is saved. Returns an error Response or null.
function checkText(v, body, { allowLinks }) {
  const why = prescreen(body, { isTeam: v.team });
  if (why) return err("blocked", why, 422);
  if (!allowLinks && hasLink(body)) return err("new_member_links", "New accounts can post links after their first 24 hours. Thanks for your patience.", 422);
  return null;
}

async function imageOwned(env, v, imageId) {
  if (imageId == null || imageId === "") return null;
  const id = Number(imageId);
  if (!Number.isSafeInteger(id)) return undefined;
  const row = await safeFirst(env, "SELECT id FROM orbit_images WHERE id = ? AND user_id = ?", id, v.id);
  return row ? id : undefined;
}

async function apiThread(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  const b = await readJson(request, 16384);
  const space = SPACE[b?.space];
  if (!space || !canRead(space, v.rank)) return err("forbidden", "You can't post in that space.", 403);
  if (!canStartThread(space, v.rank)) return err("team_only", "Only the team starts threads here. You can reply to any thread.", 403);
  if (isNewMember(v.profile, v.rank, now())) return err("new_member", "Welcome! New accounts can reply straight away and start threads after their first 24 hours.", 403);
  const title = String(b.title || "").replace(/\s+/g, " ").trim();
  const body = String(b.body || "").trim();
  if (title.length < LIMITS.titleMin || title.length > LIMITS.titleMax) return err("bad_title", `Titles are ${LIMITS.titleMin} to ${LIMITS.titleMax} characters.`);
  if (body.length < LIMITS.bodyMin || body.length > LIMITS.bodyMax) return err("bad_body", `Posts are ${LIMITS.bodyMin} to ${LIMITS.bodyMax} characters.`);
  const bad = checkText(v, `${title}\n${body}`, { allowLinks: true });
  if (bad) return bad;
  const imageId = await imageOwned(env, v, b.imageId);
  if (imageId === undefined) return err("bad_image", "That image upload wasn't found. Try attaching it again.");
  if (!v.team && !(await rateLimit(env, `orb:thread:${v.id}`, ...RATE.thread))) return slow();
  const tags = cleanTags(b.tags).join(",");
  const t = now();
  const ins = await env.DB.prepare("INSERT INTO orbit_threads (space, user_id, title, tags, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?)").bind(space.key, v.id, title, tags, t, t).run();
  const threadId = Number(ins.meta.last_row_id);
  const post = await env.DB.prepare("INSERT INTO orbit_posts (thread_id, user_id, body, image_id, is_op, created_at) VALUES (?, ?, ?, ?, 1, ?)").bind(threadId, v.id, body, imageId, t).run();
  await reindex(env, Number(post.meta.last_row_id));
  return json({ ok: true, threadId, url: `/orbit/t/${threadId}` });
}

async function apiReply(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  const b = await readJson(request, 16384);
  const thread = await safeFirst(env, "SELECT * FROM orbit_threads WHERE id = ?", Number(b?.threadId));
  if (!thread || (thread.hidden && !v.team)) return err("not_found", "That thread doesn't exist any more.", 404);
  if (!canRead(SPACE[thread.space], v.rank)) return err("forbidden", "You can't post in that space.", 403);
  if (thread.locked && !v.team) return err("locked", "This thread is locked.", 403);
  const body = String(b.body || "").trim();
  if (body.length < LIMITS.bodyMin || body.length > LIMITS.bodyMax) return err("bad_body", `Replies are ${LIMITS.bodyMin} to ${LIMITS.bodyMax} characters.`);
  const fresh = isNewMember(v.profile, v.rank, now());
  const bad = checkText(v, body, { allowLinks: !fresh });
  if (bad) return bad;
  const imageId = fresh ? null : await imageOwned(env, v, b.imageId);
  if (imageId === undefined) return err("bad_image", "That image upload wasn't found. Try attaching it again.");
  if (!(await rateLimit(env, `orb:post:${v.id}`, ...RATE.post))) return slow();
  const t = now();
  const ins = await env.DB.prepare("INSERT INTO orbit_posts (thread_id, user_id, body, image_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(thread.id, v.id, body, imageId, t).run();
  const postId = Number(ins.meta.last_row_id);
  await safeRun(env, "UPDATE orbit_threads SET replies = replies + 1, last_at = ? WHERE id = ?", t, thread.id);
  await reindex(env, postId);
  return json({ ok: true, postId, url: `/orbit/t/${thread.id}#p${postId}` });
}

async function postAndThread(env, postId) {
  return safeFirst(env, "SELECT p.*, t.space, t.locked, t.user_id AS thread_user, t.best_post_id FROM orbit_posts p JOIN orbit_threads t ON t.id = p.thread_id WHERE p.id = ?", postId);
}

async function apiReact(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  const b = await readJson(request);
  const kind = REACTION[b?.kind] ? b.kind : null;
  const p = await postAndThread(env, Number(b?.postId));
  if (!kind || !p || (p.hidden && !v.team) || !canRead(SPACE[p.space], v.rank)) return err("not_found", "That post isn't available.", 404);
  if (p.user_id === v.id) return err("own_post", "You can't react to your own post.");
  if (!(await rateLimit(env, `orb:react:${v.id}`, ...RATE.react))) return slow();
  const had = await safeFirst(env, "SELECT 1 AS x FROM orbit_reactions WHERE post_id = ? AND user_id = ? AND kind = ?", p.id, v.id, kind);
  if (had) await safeRun(env, "DELETE FROM orbit_reactions WHERE post_id = ? AND user_id = ? AND kind = ?", p.id, v.id, kind);
  else await safeRun(env, "INSERT OR IGNORE INTO orbit_reactions (post_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)", p.id, v.id, kind, now());
  if (HELPFUL_KINDS.has(kind)) await safeRun(env, "UPDATE orbit_profiles SET helpful = MAX(0, helpful + ?) WHERE user_id = ?", had ? -1 : 1, p.user_id);
  const n = Number((await safeFirst(env, "SELECT COUNT(*) AS n FROM orbit_reactions WHERE post_id = ? AND kind = ?", p.id, kind))?.n || 0);
  return json({ ok: true, on: !had, count: n });
}

async function apiReport(request, env, c, url) {
  if (!sameOrigin(request, url)) return err("forbidden", "Bad request origin.", 403);
  const v = await viewer(request, env, c); // muted members can still report
  if (!v) return needSignIn();
  const b = await readJson(request);
  const reason = REPORT_REASONS.includes(b?.reason) ? b.reason : "Other";
  const p = await postAndThread(env, Number(b?.postId));
  if (!p || !canRead(SPACE[p.space], v.rank)) return err("not_found", "That post isn't available.", 404);
  if (!(await rateLimit(env, `orb:report:${v.id}`, ...RATE.report))) return slow();
  const r = await report(env, c, v.id, p.id, reason);
  if (!r.ok) return err(r.error, r.error === "own_post" ? "You can't report your own post." : "That post isn't available.", r.error === "own_post" ? 400 : 404);
  return json({ ok: true, held: r.held, message: r.already ? "You already reported this post. Thanks." : r.held ? "Thanks. The post is hidden until the team checks it." : "Thanks. The team will take a look." });
}

async function apiBest(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  const b = await readJson(request);
  const thread = await safeFirst(env, "SELECT * FROM orbit_threads WHERE id = ?", Number(b?.threadId));
  if (!thread || !canRead(SPACE[thread.space], v.rank) || (!v.team && thread.user_id !== v.id)) return err("forbidden", "Only the person who asked can pick the best answer.", 403);
  if (thread.locked && !v.team) return err("locked", "This thread is locked.", 403);
  if (!(await rateLimit(env, `orb:best:${v.id}`, 30, 60))) return slow();
  const post = await safeFirst(env, "SELECT * FROM orbit_posts WHERE id = ? AND thread_id = ? AND is_op = 0 AND hidden = 0", Number(b?.postId), thread.id);
  if (!post) return err("not_found", "That reply isn't available.", 404);
  const prev = thread.best_post_id ? await safeFirst(env, "SELECT user_id FROM orbit_posts WHERE id = ?", thread.best_post_id) : null;
  const unmark = thread.best_post_id === post.id;
  if (prev && prev.user_id !== thread.user_id) await safeRun(env, "UPDATE orbit_profiles SET helpful = MAX(0, helpful - ?) WHERE user_id = ?", BEST_ANSWER_POINTS, prev.user_id);
  await safeRun(env, "UPDATE orbit_threads SET best_post_id = ? WHERE id = ?", unmark ? null : post.id, thread.id);
  if (!unmark && post.user_id !== thread.user_id) await safeRun(env, "UPDATE orbit_profiles SET helpful = helpful + ? WHERE user_id = ?", BEST_ANSWER_POINTS, post.user_id);
  return json({ ok: true, best: unmark ? null : post.id });
}

async function apiDelete(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  const b = await readJson(request);
  const post = await safeFirst(env, "SELECT * FROM orbit_posts WHERE id = ?", Number(b?.postId));
  if (!post || post.user_id !== v.id) return err("not_found", "That post isn't yours or doesn't exist.", 404);
  await safeRun(env, "UPDATE orbit_posts SET hidden = 2 WHERE id = ?", post.id);
  if (post.is_op) await safeRun(env, "UPDATE orbit_threads SET hidden = 2 WHERE id = ?", post.thread_id);
  else {
    await safeRun(env, "UPDATE orbit_threads SET replies = MAX(0, replies - 1) WHERE id = ?", post.thread_id);
    const th = await safeFirst(env, "SELECT user_id, best_post_id FROM orbit_threads WHERE id = ?", post.thread_id);
    if (th?.best_post_id === post.id) {
      await safeRun(env, "UPDATE orbit_threads SET best_post_id = NULL WHERE id = ?", post.thread_id);
      if (th.user_id !== post.user_id) await safeRun(env, "UPDATE orbit_profiles SET helpful = MAX(0, helpful - ?) WHERE user_id = ?", BEST_ANSWER_POINTS, post.user_id);
    }
  }
  await reindex(env, post.id);
  return json({ ok: true, url: post.is_op ? "/orbit" : `/orbit/t/${post.thread_id}` });
}

async function apiMod(request, env, c, url) {
  if (!sameOrigin(request, url)) return err("forbidden", "Bad request origin.", 403);
  const v = await viewer(request, env, c);
  if (!v) return needSignIn();
  const b = await readJson(request);
  const r = await moderate(env, c, v.id, String(b?.action || ""), { postId: Number(b?.postId), threadId: Number(b?.threadId) });
  if (!r.ok) return err(r.error, r.error === "team_only" ? "Team only." : "That didn't work.", r.error === "team_only" ? 403 : 400);
  return json(r);
}

// Raw image body. The client re-encodes to WebP/JPEG (which also drops
// EXIF location data); the server checks the type by magic bytes and size.
function sniff(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  return null;
}

async function apiImage(request, env, c, url) {
  const { res, v } = await guard(request, env, c, url);
  if (res) return res;
  if (isNewMember(v.profile, v.rank, now())) return err("new_member", "New accounts can add images after their first 24 hours.", 403);
  if (Number(request.headers.get("content-length") || 0) > LIMITS.imageMaxBytes) return err("too_big", "Images are up to 400 KB after resizing.", 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > LIMITS.imageMaxBytes || bytes.length < 16) return err("too_big", "Images are up to 400 KB after resizing.", 413);
  const mime = sniff(bytes);
  if (!mime) return err("bad_type", "Use a PNG, JPEG, WebP or GIF image.", 415);
  if (!(await rateLimit(env, `orb:image:${v.id}`, ...RATE.image))) return slow();
  const ins = await env.DB.prepare("INSERT INTO orbit_images (user_id, mime, data, created_at) VALUES (?, ?, ?, ?)").bind(v.id, mime, bytes, now()).run();
  return json({ ok: true, imageId: Number(ins.meta.last_row_id) });
}

// An image is served once it is attached to a visible post. In a
// members-only space the URL must carry a valid, unexpired signature.
async function serveImage(env, id, url) {
  const rows = await safeAll(env,
    `SELECT i.mime, i.data, t.space FROM orbit_images i JOIN orbit_posts p ON p.image_id = i.id JOIN orbit_threads t ON t.id = p.thread_id
     WHERE i.id = ? AND p.hidden = 0 AND t.hidden = 0`, id);
  if (!rows.length) return new Response("not found", { status: 404 });
  const row = rows[0];
  const gated = rows.every((r) => (SPACE[r.space]?.rank ?? 99) > 0);
  if (gated) {
    const exp = Number(url.searchParams.get("e") || 0);
    const k = url.searchParams.get("k") || "";
    if (!exp || exp < now() || exp > now() + 3 * 3600 || k !== (await imgSig(env, id, exp))) return new Response("forbidden", { status: 403 });
  }
  const data = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
  return new Response(data, { headers: { "content-type": row.mime, "cache-control": gated ? "private, max-age=3600" : "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}

async function apiMe(request, env, c) {
  const v = await viewer(request, env, c);
  if (!v) return json({ ok: true, signedIn: false, login: oidcEnabled(env) });
  return json({ ok: true, signedIn: true, id: v.id, name: v.name, tier: v.tier, team: v.team, newMember: isNewMember(v.profile, v.rank, now()), mutedUntil: Number(v.profile?.muted_until || 0) });
}

// Mini App clients swap initData (header) for a short-lived chat ticket, so
// no reusable credential ever rides in the WebSocket URL.
async function apiChatTicket(request, env, c, url) {
  if (!sameOrigin(request, url)) return err("forbidden", "Bad request origin.", 403);
  const v = await viewer(request, env, c);
  if (!v) return needSignIn();
  const b = await readJson(request);
  const space = SPACE[b?.space];
  if (!space || !canRead(space, v.rank)) return err("forbidden", "Members only.", 403);
  const ticket = await mintChatTicket(env, v.id, space.key);
  if (!ticket) return err("unavailable", "Live chat is being set up.", 503);
  return json({ ok: true, ticket });
}

// Live chat: authenticate here, then hand the socket to the space's Durable Object.
async function chatSocket(request, env, c, key, url) {
  if (request.headers.get("upgrade") !== "websocket") return err("upgrade_required", "WebSocket only.", 426);
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return err("forbidden", "Bad request origin.", 403);
  const space = SPACE[key];
  if (!space || !env.ORBIT_CHAT) return err("not_found", "No live chat here.", 404);
  const ticket = url.searchParams.get("ticket") || "";
  const v = ticket ? await viewerFromChatTicket(env, c, ticket, space.key) : await viewer(request, env, c);
  if (!canRead(space, v?.rank ?? 0)) return err("forbidden", "Members only.", 403);
  const nowS = now();
  const who_ = v ? {
    id: v.id, name: v.name, tier: v.tier, team: v.team,
    canPost: Number(v.profile?.muted_until || 0) <= nowS,
    newMember: isNewMember(v.profile, v.rank, nowS),
  } : null;
  const stub = env.ORBIT_CHAT.get(env.ORBIT_CHAT.idFromName(space.key));
  const headers = new Headers(request.headers);
  headers.set("x-orbit-user", who_ ? JSON.stringify(who_) : "");
  headers.set("x-orbit-space", space.key);
  return stub.fetch(new Request("https://chat.internal/connect", { headers }));
}

// ---- router ----------------------------------------------------------------------------

export async function handle(request, env, c, url) {
  const p = url.pathname;
  if (!(p === "/orbit" || p.startsWith("/orbit/") || p.startsWith("/api/orbit/"))) return null;
  const method = request.method;

  if (p.startsWith("/api/orbit/")) {
    let m;
    if ((m = p.match(/^\/api\/orbit\/chat\/([a-z-]{2,30})$/))) return chatSocket(request, env, c, m[1], url);
    if ((m = p.match(/^\/api\/orbit\/img\/(\d{1,10})$/)) && method === "GET") return serveImage(env, Number(m[1]), url);
    if (p === "/api/orbit/me" && method === "GET") return apiMe(request, env, c);
    if (p === "/api/orbit/frag" && method === "GET") {
      const target = new URL(safeNext(url.searchParams.get("path") || "/orbit"), url.origin);
      const v = await viewer(request, env, c);
      const b = (await bodyFor(env, c, v, target)) || notFoundBody;
      return json({ ok: true, status: b.status || 200, title: `${b.title} · OrbitTitans`, html: b.html });
    }
    if (method !== "POST") return err("method_not_allowed", "Use POST.", 405);
    if (p === "/api/orbit/logout") return sameOrigin(request, url) ? logout(request, env) : err("forbidden", "Bad request origin.", 403);
    const route = { thread: apiThread, reply: apiReply, react: apiReact, report: apiReport, best: apiBest, delete: apiDelete, mod: apiMod, image: apiImage, "chat-ticket": apiChatTicket }[p.slice("/api/orbit/".length)];
    if (!route) return err("not_found", "Unknown endpoint.", 404);
    if (!env.DB) return err("unavailable", "The forum is being set up. Please try again soon.", 503);
    try { return await route(request, env, c, url); }
    catch (e) { console.warn("orbit api failed", String(e?.message || e)); return err("unavailable", "The forum is being set up. Please try again soon.", 503); }
  }

  if (method !== "GET" && method !== "HEAD") return new Response("method not allowed", { status: 405 });
  if (p === "/orbit/login") {
    if (!oidcEnabled(env)) return Response.redirect(`https://t.me/${c.bot}?start=orbit`, 302);
    return loginRedirect(env, c, url.searchParams.get("next"));
  }
  if (p === "/orbit/auth/callback") {
    if (!oidcEnabled(env)) return Response.redirect(`${url.origin}/orbit`, 302);
    return loginCallback(request, env, c, url);
  }
  const v = await viewer(request, env, c);
  const b = (await bodyFor(env, c, v, url)) || notFoundBody;
  return orbitPage(b, url);
}
