// Phase 2 (Learn): public Academy hub + lesson pages, glossary, /api/live.
//
// Content comes from the evergreen LIBRARY in src/bot/content.js — the same
// lessons that rotate through the Telegram channel, so the site and the
// channel never drift apart. The paid TRACKS lessons in
// src/bot/premium/academy.js are deliberately NOT published here: they are
// Scout/Pro membership content and stay inside the bot.
//
// Education only. Every surface carries NFA_SHORT and the layout footer
// carries the full DISCLAIMER. No buy links, no price targets, no tip
// language; see NEUTRALISE below for the few library phrases softened in
// this layer (content.js itself is untouched).
import { LIBRARY, SLOTS, buildQuiz, londonTime, slotAt } from "../bot/content.js";
import { NFA_SHORT, SITE, esc, page, safeFirst } from "./layout.js";

// esc() covers & < > but not quotes; attribute values need those too.
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

// Copy audit of the library entries surfaced here. Three phrases read as
// tip/watchlist language on a public page, so they are neutralised in this
// layer only. Everything else was reviewed and kept as-is (definitions and
// process explainers; "Members get…" lines are membership funnel, not tips).
const NEUTRALISE = [
  [/what is early, crowded or fading/i, "what is new, crowded or fading"],
  [/Name one narrative you think is early/, "Name one narrative you think is just starting"],
  [/the projects we are watching/, "the projects covered"],
];
const neutralise = (s) => NEUTRALISE.reduce((out, [re, to]) => out.replace(re, to), String(s ?? ""));

export function slugify(title) {
  return String(title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents left by NFKD
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const KIND_LABEL = {
  academy: "Titan Academy",
  safety: "Safety Check",
  monday: "Monday Orbit",
  research: "Research Desk",
  terms: "Titan Terms",
};

// Lesson groups in hub order. `morePrefix` mirrors the channel captions:
// Monday posts end with a "Your move" prompt, safety posts with an action.
const GROUPS = [
  { kind: "academy", heading: "Academy lessons", blurb: "Two-minute basics: wallets, gas, stablecoins, DeFi and more." },
  { kind: "safety", heading: "Safety checks", blurb: "Habits that keep your wallet and accounts yours." },
  { kind: "monday", heading: "Monday Orbit explainers", blurb: "How to think about the week before the charts." },
  { kind: "research", heading: "Research Desk explainers", blurb: "How the desk reads projects, unlocks and flows." },
];
const MORE_PREFIX = { monday: "Your move → ", safety: "Do this today → " };

let INDEX = null;

// All learn entries: lessons (academy/safety/monday/research) then glossary
// terms. Slugs are slugified titles, deduplicated with -2, -3… in library
// order, so they are stable as long as existing titles do not change.
// Lessons live at /academy/<slug>; terms at /glossary#<slug>.
export function buildIndex() {
  if (!INDEX) {
    const used = new Set();
    const claim = (title, kind) => {
      const base = slugify(title) || `${kind}-lesson`;
      let slug = base;
      for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
      used.add(slug);
      return slug;
    };
    INDEX = [];
    for (const { kind } of GROUPS) {
      for (const [rawTitle, rawBody, rawMore] of LIBRARY[kind] || []) {
        const title = neutralise(rawTitle);
        const body = neutralise([rawBody, rawMore ? `${MORE_PREFIX[kind] || ""}${rawMore}` : ""]
          .filter(Boolean).join("\n\n"));
        INDEX.push({ slug: claim(title, kind), kind, title, body });
      }
    }
    for (const [rawTerm, rawDef] of LIBRARY.terms || []) {
      const title = neutralise(rawTerm);
      INDEX.push({ slug: claim(title, "terms"), kind: "terms", title, body: neutralise(rawDef) });
    }
  }
  return INDEX.map((e) => ({ ...e }));
}

const lessons = () => buildIndex().filter((e) => e.kind !== "terms");
const excerpt = (body, max = 150) => {
  const first = String(body).split(/\n+/)[0].trim();
  if (first.length <= max) return first;
  return `${first.slice(0, max).replace(/\s+\S*$/, "")}…`;
};
const searchText = (e) => escAttr(`${e.title} ${KIND_LABEL[e.kind]} ${e.body}`.toLowerCase());

const username = (value, fallback) =>
  (/^[A-Za-z0-9_]{3,32}$/.test(String(value || "")) ? String(value) : fallback);
const channelOf = (env, c) => username(c?.channel || env?.CHANNEL_USERNAME, "OrbitTitans_Intel");
const groupOf = (env, c) => username(c?.group || env?.GROUP_USERNAME, "OrbitVault_web");

function cta(env, c) {
  return `<div class="card">
    <h3>Learn with the Titans</h3>
    <p>New lessons, safety checks and a daily quiz land on Telegram first. Free, no hype.</p>
    <p>
      <a class="btn btn--lime btn--sm" href="https://t.me/${escAttr(channelOf(env, c))}" target="_blank" rel="noopener">Follow the channel</a>
      <a class="btn btn--ghost btn--sm" href="https://t.me/${escAttr(groupOf(env, c))}" target="_blank" rel="noopener">Join the Vault</a>
    </p>
    <p class="muted">${esc(NFA_SHORT)}</p>
  </div>`;
}

function hubPage(env, c) {
  const all = lessons();
  const sections = GROUPS.map(({ kind, heading, blurb }) => {
    const cards = all.filter((e) => e.kind === kind).map((e) => `
        <article class="card" data-search="${searchText(e)}">
          <span class="badge">${esc(KIND_LABEL[e.kind])}</span>
          <h3><a href="/academy/${escAttr(e.slug)}">${esc(e.title)}</a></h3>
          <p>${esc(excerpt(e.body))}</p>
        </article>`).join("");
    return `
    <section data-learn-group>
      <h2>${esc(heading)}</h2>
      <p>${esc(blurb)}</p>
      <div class="grid">${cards}
      </div>
    </section>`;
  }).join("");
  const body = `
  <p class="eyebrow">OrbitTitans Academy</p>
  <h1>Learn Web3, simply.</h1>
  <p>Short, plain-English lessons from the channel — wallets, safety, research habits and the words everyone throws around. Read in any order.</p>
  <p class="muted">${esc(NFA_SHORT)}</p>
  <div class="search-row">
    <input type="search" data-learn-search placeholder="Search lessons…" aria-label="Search lessons" autocomplete="off" />
  </div>
  <p class="muted" data-learn-count aria-live="polite">${all.length} lessons</p>
  <p class="notice" data-learn-empty hidden>No lessons match that search yet. Try a shorter word, or browse the full list below.</p>
${sections}
  <section class="card">
    <h3>New to the jargon?</h3>
    <p>TVL, FDV, slippage, rug pull — every term decoded in one place.</p>
    <p><a class="btn btn--ghost btn--sm" href="/glossary">Open the glossary</a></p>
  </section>
${cta(env, c)}`;
  return page({
    title: "Academy — Learn Web3, simply",
    desc: "Free OrbitTitans lessons: wallets, gas fees, stablecoins, DeFi, safety habits and research basics. Education only, NFA.",
    path: "/academy",
    body,
    script: "/learn.js",
  });
}

function lessonPage(entry, env, c) {
  const all = lessons();
  const i = all.findIndex((e) => e.slug === entry.slug);
  const prev = i > 0 ? all[i - 1] : null;
  const next = i >= 0 && i < all.length - 1 ? all[i + 1] : null;
  const url = `${SITE}/academy/${entry.slug}`;
  const shareText = `${entry.title} — ${KIND_LABEL[entry.kind]} · OrbitTitans`;
  const share = [
    ["Telegram", `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(shareText)}`],
    ["X", `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(url)}`],
    ["WhatsApp", `https://wa.me/?text=${encodeURIComponent(`${shareText} ${url}`)}`],
  ].map(([label, href]) =>
    `<a class="share__btn" href="${escAttr(href)}" target="_blank" rel="noopener">Share on ${label}</a>`).join("");
  const paragraphs = entry.body.split(/\n+/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `  <p>${esc(p)}</p>`).join("\n");
  const navLink = (e, label) => (e
    ? `<a class="btn btn--ghost btn--sm" href="/academy/${escAttr(e.slug)}">${label}: ${esc(e.title)}</a>` : "");
  const body = `
  <p><a href="/academy">← All lessons</a></p>
  <span class="badge">${esc(KIND_LABEL[entry.kind])}</span>
  <h1>${esc(entry.title)}</h1>
${paragraphs}
  <p class="disclaimer">${esc(NFA_SHORT)}</p>
  <div class="share">
    <span class="share__label">Share</span>
    ${share}
    <button type="button" class="share__btn" data-copy="${escAttr(url)}">Copy link</button>
    <span class="muted" data-copy-status aria-live="polite"></span>
  </div>
  <p>${navLink(prev, "← Previous")} ${navLink(next, "Next →")}</p>
${cta(env, c)}`;
  return page({
    title: entry.title,
    desc: excerpt(entry.body, 155),
    path: `/academy/${entry.slug}`,
    body,
    script: "/learn.js",
    ogType: "article",
  });
}

function glossaryPage(env, c) {
  const terms = buildIndex().filter((e) => e.kind === "terms")
    .sort((a, b) => a.title.localeCompare(b.title, "en"));
  const letters = [...new Set(terms.map((e) => e.title[0].toUpperCase()))];
  const sections = letters.map((letter) => {
    const cards = terms.filter((e) => e.title[0].toUpperCase() === letter).map((e) => `
        <article class="card" id="${escAttr(e.slug)}" data-search="${searchText(e)}">
          <h3><a href="#${escAttr(e.slug)}">${esc(e.title)}</a></h3>
          <p>${esc(e.body)}</p>
        </article>`).join("");
    return `
    <section data-learn-group>
      <h2>${esc(letter)}</h2>
      <div class="grid">${cards}
      </div>
    </section>`;
  }).join("");
  const body = `
  <p class="eyebrow">Titan Terms</p>
  <h1>Glossary</h1>
  <p>Web3 words in plain English. One term lands on the channel every Saturday; the full list lives here.</p>
  <p class="muted">${esc(NFA_SHORT)}</p>
  <div class="search-row">
    <input type="search" data-learn-search placeholder="Search terms…" aria-label="Search glossary terms" autocomplete="off" />
  </div>
  <p class="muted" data-learn-count aria-live="polite">${terms.length} terms</p>
  <p class="notice" data-learn-empty hidden>No terms match that search yet. Try a shorter word, or ask in the Vault.</p>
${sections}
${cta(env, c)}`;
  return page({
    title: "Glossary — Web3 terms in plain English",
    desc: "OrbitTitans glossary: TVL, FDV, slippage, MEV, rug pulls and more, decoded simply. Education only, NFA.",
    path: "/glossary",
    body,
    script: "/learn.js",
  });
}

function notFoundPage(slug) {
  const res = page({
    title: "Lesson not found",
    desc: "That OrbitTitans lesson does not exist. Browse the Academy or the glossary instead.",
    path: "/academy",
    body: `
  <h1>Lesson not found</h1>
  <p>There is no lesson at <code>/academy/${esc(slug)}</code>. It may have been renamed, or the link has a typo.</p>
  <p>
    <a class="btn btn--lime btn--sm" href="/academy">Browse all lessons</a>
    <a class="btn btn--ghost btn--sm" href="/glossary">Open the glossary</a>
  </p>
  <p class="muted">${esc(NFA_SHORT)}</p>`,
  });
  const headers = new Headers(res.headers);
  headers.set("cache-control", "no-store");
  return new Response(res.body, { status: 404, headers });
}

const SLOT_LABEL = { spark: "Daily Spark", feature: "Main feature", quiz: "Daily quiz", vault: "Vault talk" };

// Next scheduled drop strictly after `now`, from the UK-time TIMETABLE.
// London offsets are whole hours, so stepping UTC hour boundaries is exact.
export function nextDrop(now = new Date()) {
  const start = Math.floor(now.getTime() / 3600000) * 3600000 + 3600000;
  for (let i = 0; i < 8 * 24; i++) {
    const at = new Date(start + i * 3600000);
    const { dow, hour, slot } = slotAt(at);
    if (!slot) continue;
    return {
      slot,
      kind: slot === "feature" ? (SLOTS[dow]?.kind ?? "feature") : slot,
      label: SLOT_LABEL[slot] || slot,
      at: at.toISOString(),
      ukTime: `${String(hour).padStart(2, "0")}:00`,
      ukDay: londonTime(at).day,
    };
  }
  return null; // unreachable: the timetable has slots every day
}

// posts.title is stored HTML-escaped (see scheduler.js); JSON consumers
// render with textContent, so hand them the plain text back.
const unesc = (s) => String(s ?? "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");

async function liveJson(env, c) {
  const row = await safeFirst(env,
    "SELECT kind, title, chat, message_id, created_at FROM posts " +
    "WHERE message_id IS NOT NULL AND title IS NOT NULL ORDER BY created_at DESC LIMIT 1");
  let latestPost = null;
  if (row) {
    const chatUser = /^@([A-Za-z0-9_]{3,32})$/.exec(String(row.chat || ""))?.[1];
    const messageId = Number(row.message_id);
    latestPost = {
      title: unesc(row.title),
      kind: row.kind || null,
      created_at: Number(row.created_at) || null,
      at: Number(row.created_at) ? new Date(Number(row.created_at) * 1000).toISOString() : null,
      url: chatUser && Number.isInteger(messageId) && messageId > 0
        ? `https://t.me/${chatUser}/${messageId}` : null,
    };
  }
  // Today's quiz, question and options only. The correct index and the
  // explanation are deliberately omitted so the homepage cannot leak the
  // answer before people tap through to the channel poll.
  const { quiz } = buildQuiz(new Date());
  return Response.json({
    latestPost,
    quiz: {
      question: quiz.question.replace(/^🧠 Daily quiz:\s*/, ""),
      options: quiz.options.map(String),
    },
    nextDrop: nextDrop(new Date()),
    channel: `https://t.me/${channelOf(env, c)}`,
    vault: `https://t.me/${groupOf(env, c)}`,
  }, { headers: { "cache-control": "public, max-age=60" } });
}

// Returns a Response for Learn routes, or null so the coordinator can fall
// through to other handlers / static assets.
export async function handle(request, env = {}, c = {}, url = new URL(request.url)) {
  const path = url.pathname;
  const isLearn = path === "/academy" || path.startsWith("/academy/")
    || path === "/glossary" || path === "/api/live";
  if (!isLearn) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ error: "method_not_allowed" },
      { status: 405, headers: { allow: "GET, HEAD", "cache-control": "no-store" } });
  }
  if (path.length > 1 && path.endsWith("/")) {
    return new Response(null, { status: 301, headers: { location: path.replace(/\/+$/, "") } });
  }
  if (path === "/academy") return hubPage(env, c);
  if (path === "/glossary") return glossaryPage(env, c);
  if (path === "/api/live") return liveJson(env, c);
  // /academy/<slug> — single segment only.
  const raw = path.slice("/academy/".length);
  let slug = raw;
  try { slug = decodeURIComponent(raw); } catch { /* keep raw; lookup will miss */ }
  if (!slug || slug.includes("/")) return notFoundPage(slug);
  const entry = lessons().find((e) => e.slug === slug);
  return entry ? lessonPage(entry, env, c) : notFoundPage(slug);
}
