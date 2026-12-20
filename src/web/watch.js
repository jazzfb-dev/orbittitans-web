// Project Watch desk: coming-soon page, (gated) report pages, suggestion
// intake and the weekly recheck stub.
//
// LEGAL GATE (UK FSMA s21): no live reports or ratings of real projects
// until legal review. Real rows are shown ONLY when status='published' AND
// env.WATCH_LIVE === "1" — the default (unset) is off, and when off we do
// not even query for real projects. The one example report is fictional,
// labelled as such in its title and throughout its body. No trading links,
// no price predictions or charts, no picks language anywhere.
import { page, esc, json, readJson, safeAll, safeFirst, safeRun, rateLimit, clientIp, DISCLAIMER, NFA_SHORT } from "./layout.js";
import { CHECKS, CHECK_BY_ID, rateProject, validateSuggestion, safeHttpUrl } from "./watch-core.js";

// The single switch for live reports. Exact string "1" only — "true",
// "yes", 1, etc. all stay off, so a config typo cannot open the gate.
export const isWatchLive = (env) => env?.WATCH_LIVE === "1";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const RATINGS = new Set(["green", "amber", "red"]);
const ratingBadge = (rating, prefix = "") =>
  RATINGS.has(rating)
    ? `<span class="badge badge--${rating}">${esc(prefix + rating[0].toUpperCase() + rating.slice(1))}</span>`
    : `<span class="badge badge--grey">${esc(prefix + "Unrated")}</span>`;

// esc() covers & < > for text nodes; attribute values also need quotes.
const attr = (s) => esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Evidence links: http/https only, attribute-escaped, noopener. Anything
// else (javascript:, data:, malformed) renders as plain text, never a link.
function evidenceLink(url) {
  const safe = safeHttpUrl(typeof url === "string" ? url : "");
  if (!safe) return "";
  return ` <a href="${attr(safe)}" target="_blank" rel="noopener noreferrer">Evidence</a>`;
}

// Watch pages are never publicly cached: turning WATCH_LIVE off must hide
// reports immediately, not after a CDN copy expires.
function watchPage(opts, status = 200) {
  const res = page(opts);
  const headers = new Headers(res.headers);
  headers.set("cache-control", "no-store");
  return new Response(res.body, { status, headers });
}

const fmtDate = (secs) => {
  const n = Number(secs || 0);
  if (!n) return "not recorded";
  const ms = n > 1e12 ? n : n * 1000;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? "not recorded"
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
};

const CONFLICTS_LINE =
  "Conflicts: no paid placements. A project cannot pay for a report, a rating, a listing or a removal. " +
  "If the desk ever holds a position in something it reports on, that is declared on the report itself.";

const RATING_MEANINGS = `
  <h2>What the ratings mean</h2>
  <div class="grid">
    <div class="card"><h3>${ratingBadge("green")} Lower observed risk</h3>
      <p>Every hard check passes and at least 9 of 12 checks pass. That means fewer red flags were found — <strong>lower risk never means safe</strong>. Projects can still fail, be hacked or go to zero.</p></div>
    <div class="card"><h3>${ratingBadge("amber")} Mixed picture</h3>
      <p>Hard checks pass, but several other checks fail or could not be verified. Treat every gap as a risk until you have checked it yourself.</p></div>
    <div class="card"><h3>${ratingBadge("red")} Serious red flags</h3>
      <p>A hard check failed, or five or more checks were missed. We publish reds and failures too, not only passes — a desk that only publishes good news is advertising, not research.</p></div>
  </div>
  <p>A rating is a summary of risk checks at the date shown. It is not a recommendation, not a prediction, and not a promise that anything is safe. A missing report is not a pass: most projects will never be reported on at all.</p>`;

const checksSummary = () => `
  <h2>The 12 checks</h2>
  <p>Every report works through the same 12 checks, with evidence linked for each one. Checks marked <strong>hard fail</strong> cap the rating at red on their own. “Unknown” counts as a miss — we do not give the benefit of the doubt.</p>
  <ol class="checks">
    ${CHECKS.map((c) => `<li><span class="mark">${c.id}.</span><span><strong>${esc(c.title)}</strong>${c.hard ? ' <span class="badge badge--red">hard fail</span>' : ""}<br />${esc(c.what)}</span></li>`).join("\n    ")}
  </ol>`;

const SUGGEST_FORM = `
  <h2>Suggest a project for the desk to look at</h2>
  <p>Suggestions are research leads, not listings. Suggesting a project does not get it reported on, rated or endorsed, and most suggestions will not become reports. Never send a wallet seed phrase or private key — to us or to anyone.</p>
  <form class="tool" id="suggest-form" method="post" action="/api/suggest">
    <input type="text" name="name" maxlength="80" required placeholder="Project name" aria-label="Project name" autocomplete="off" />
    <input type="text" name="chain" maxlength="40" required placeholder="Chain" aria-label="Chain" autocomplete="off" />
    <input type="text" name="address" maxlength="128" placeholder="Public contract address (optional)" aria-label="Public contract address (optional)" autocomplete="off" />
    <input type="text" name="link" maxlength="500" placeholder="Official link, https://… (optional)" aria-label="Official link (optional)" autocomplete="off" inputmode="url" />
    <textarea name="why" maxlength="500" placeholder="Why should the desk look? What should we check first? (optional)" aria-label="Why should the desk look? (optional)"></textarea>
    <button class="btn" type="submit">Send suggestion</button>
  </form>
  <p id="suggest-status" role="status" aria-live="polite"></p>`;

// The one fictional example. Invented end to end: no such project, no
// contract, no evidence links, illustrative rating only.
const EXAMPLE = {
  slug: "example-token",
  name: "Example Token — fictional, for illustration only",
  chain: "Fictional chain",
  summary:
    "This is an invented example showing what a Project Watch report will look like. " +
    "Example Token does not exist, has no contract and cannot be traded. Anyone using this name is not this example. " +
    "The checks and rating below are made up to illustrate the format.",
  conflicts: "Conflicts: none — this is a fictional example, not a real project. " + CONFLICTS_LINE,
  // 8 pass (incl. all hard checks), 2 fail, 2 unknown => illustrative amber.
  checks: {
    1: ["pass", "Illustrative: in a real report this would link to the verified contract."],
    2: ["pass", "Illustrative: selling works and the tax is disclosed."],
    3: ["pass", "Illustrative: owner powers sit behind a timelock and multisig."],
    4: ["pass", "Illustrative: liquidity lock shown with an end date."],
    5: ["fail", "Illustrative: a few wallets hold a large share of supply."],
    6: ["unknown", "Illustrative: no audit could be found."],
    7: ["pass", "Illustrative: team is identifiable with a track record."],
    8: ["fail", "Illustrative: a large unlock is coming with no published schedule."],
    9: ["pass", "Illustrative: a working product with real usage."],
    10: ["pass", "Illustrative: criticism is answered, not deleted."],
    11: ["pass", "Illustrative: no scam-list entries found."],
    12: ["unknown", "Illustrative: not an NFT project, so this counts as a miss."],
  },
};

function exampleCard() {
  const r = rateProject(Object.entries(EXAMPLE.checks).map(([id, [status]]) => ({ check_id: Number(id), status })));
  return `
  <div class="card">
    <h3><a href="/watch/example-token">Example Token — fictional, for illustration only</a></h3>
    <p>${ratingBadge(r.rating, "Illustrative rating: ")} <span class="badge badge--grey">Fictional example</span></p>
    <p>An invented report showing the format: the 12 checks, the evidence notes, the conflicts line and the rating history. It is not a real project and not a recommendation of anything.</p>
  </div>`;
}

async function deskPage(env) {
  const live = isWatchLive(env);
  // Gate: when WATCH_LIVE is off we do not query real projects at all.
  const published = live
    ? await safeAll(env,
        "SELECT slug, name, chain, rating, checked_at FROM watch_projects WHERE status = 'published' ORDER BY checked_at DESC, id DESC LIMIT 50")
    : [];

  const list = published.length ? `
  <h2>Published reports</h2>
  <div class="grid">
    ${published.map((p) => `
    <div class="card">
      <h3>${SLUG_RE.test(p.slug || "") ? `<a href="/watch/${attr(p.slug)}">${esc(p.name)}</a>` : esc(p.name)}</h3>
      <p>${ratingBadge(p.rating)} <span class="muted">${esc(p.chain || "")} · last checked ${esc(fmtDate(p.checked_at))}</span></p>
    </div>`).join("")}
  </div>` : "";

  const body = `
  <p class="badge badge--grey">Project Watch</p>
  <h1>${published.length ? "Project Watch reports" : "Project Watch is coming soon"}</h1>
  ${published.length ? "" : `<div class="notice"><p><strong>No live reports are published yet.</strong> The desk is being built and checked first. Until it launches, this page explains how it will work, shows one clearly fictional example, and takes suggestions. Nothing here is a report on, or a recommendation of, any real project.</p></div>`}
  <p class="muted">${esc(NFA_SHORT)}</p>
  <h2>How it will work</h2>
  <ol>
    <li>Members suggest projects. A suggestion is a research lead, not a listing, and most will not become reports.</li>
    <li>The desk works through the same 12 risk checks for every project, linking evidence for each check.</li>
    <li>The report is published whatever the result — passes, failures and reds alike. A project cannot pay to be included, improved or removed.</li>
    <li>Reports are rechecked weekly. Ratings can move up or down, and a report can be withdrawn if the facts change; the rating history stays visible.</li>
  </ol>
  <p>${esc(CONFLICTS_LINE)}</p>
  ${list}
  <h2>See the format</h2>
  ${exampleCard()}
  ${checksSummary()}
  ${RATING_MEANINGS}
  ${SUGGEST_FORM}
  <p class="disclaimer">${esc(DISCLAIMER)}</p>`;

  return watchPage({
    title: published.length ? "Project Watch reports" : "Project Watch — coming soon",
    desc: "Project Watch is coming soon: 12 risk checks per project, failures published too, no paid placements. Education and research only, not financial advice.",
    path: "/watch", body, script: "/watch.js",
  });
}

function checksList(rowsById, { fictional = false } = {}) {
  const mark = { pass: ["✓", "mark--pass", "Pass"], fail: ["✗", "mark--fail", "Fail"], unknown: ["?", "mark--unknown", "Unknown"] };
  return `<ol class="checks">
    ${CHECKS.map((c) => {
      const row = rowsById.get(c.id) || {};
      const status = ["pass", "fail", "unknown"].includes(row.status) ? row.status : "unknown";
      const [symbol, cls, label] = mark[status];
      return `<li><span class="mark ${cls}" aria-hidden="true">${symbol}</span><span><strong>${esc(c.title)}</strong>${c.hard ? ' <span class="badge badge--red">hard fail</span>' : ""} — ${label}${row.note ? `<br />${esc(row.note)}` : ""}${fictional ? "" : evidenceLink(row.evidence_url)}</span></li>`;
    }).join("\n    ")}
  </ol>`;
}

function reportBody({ name, chain, summary, conflicts, rating, checkedLabel, rowsById, history, fictional }) {
  const r = rateProject([...rowsById.entries()].map(([id, row]) => ({ check_id: id, status: row.status })));
  return `
  ${fictional ? `<div class="notice"><p><strong>FICTIONAL EXAMPLE — for illustration only.</strong> Example Token does not exist. This is not a report on a real project and not a recommendation of anything.</p></div>` : ""}
  <p class="badge badge--grey">Project Watch${fictional ? " · fictional example" : ""}</p>
  <h1>${esc(name)}</h1>
  <p>${ratingBadge(rating, fictional ? "Illustrative rating: " : "")} <span class="muted">${esc(chain || "")} · last checked ${esc(checkedLabel)} · ${r.passes} of 12 checks pass, ${r.fails} fail, ${r.unknowns} unknown</span></p>
  <p class="muted">${esc(NFA_SHORT)}</p>
  ${summary ? `<p>${esc(summary)}</p>` : ""}
  <h2>The 12 checks${fictional ? " (illustrative)" : ""}</h2>
  ${checksList(rowsById, { fictional })}
  <p>${esc(conflicts || CONFLICTS_LINE)}</p>
  <h2>Rating history</h2>
  ${history.length
    ? `<ul>${history.map((h) => `<li>${esc(h.created_at ? fmtDate(h.created_at) : "Illustrative")}: ${esc(h.old_rating || "unrated")} → ${esc(h.new_rating || "unrated")}${h.reason ? ` — ${esc(h.reason)}` : ""}</li>`).join("")}</ul>`
    : "<p>No rating changes recorded.</p>"}
  ${RATING_MEANINGS}
  ${fictional ? `<div class="notice"><p><strong>Reminder: fictional example.</strong> Nothing on this page describes a real project.</p></div>` : ""}
  <p class="disclaimer">${esc(DISCLAIMER)}</p>`;
}

function examplePage() {
  const rowsById = new Map(Object.entries(EXAMPLE.checks).map(([id, [status, note]]) => [Number(id), { status, note }]));
  const rating = rateProject([...rowsById.entries()].map(([id, row]) => ({ check_id: id, status: row.status }))).rating;
  return watchPage({
    title: "Example Token — fictional, for illustration only",
    desc: "A fictional Project Watch example report, for illustration only. Not a real project, not financial advice.",
    path: "/watch/example-token",
    body: reportBody({
      name: EXAMPLE.name, chain: EXAMPLE.chain, summary: EXAMPLE.summary,
      conflicts: EXAMPLE.conflicts, rating, checkedLabel: "not applicable (fictional)",
      rowsById, fictional: true,
      history: [{ created_at: 0, old_rating: null, new_rating: rating, reason: "Illustrative history entry for the fictional example." }],
    }),
  });
}

function notFoundPage() {
  return watchPage({
    title: "No report here",
    desc: "No Project Watch report at this address. Education and research only, not financial advice.",
    path: "/watch",
    body: `
  <h1>No report here</h1>
  <p>There is no published Project Watch report at this address. A missing report is not a pass — most projects are never reported on at all.</p>
  <p><a href="/watch">Back to Project Watch</a></p>
  <p class="disclaimer">${esc(DISCLAIMER)}</p>`,
  }, 404);
}

async function reportPage(env, slug) {
  if (slug === EXAMPLE.slug) return examplePage();
  if (!SLUG_RE.test(slug)) return notFoundPage();
  // Gate: off means real reports do not exist as far as the web is
  // concerned — same 404 whether or not a row is sitting in the DB.
  if (!isWatchLive(env)) return notFoundPage();

  const project = await safeFirst(env,
    "SELECT id, slug, name, chain, summary, rating, conflicts, checked_at FROM watch_projects WHERE slug = ? AND status = 'published'", slug);
  if (!project) return notFoundPage();

  const checkRows = await safeAll(env,
    "SELECT check_id, status, evidence_url, note FROM watch_checks WHERE project_id = ?", project.id);
  const rowsById = new Map(checkRows.filter((r) => CHECK_BY_ID.has(Number(r.check_id)))
    .map((r) => [Number(r.check_id), r]));
  const history = await safeAll(env,
    "SELECT old_rating, new_rating, reason, created_at FROM watch_history WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT 50", project.id);

  return watchPage({
    // layout esc() does not escape quotes and the title lands inside meta
    // attributes, so strip quotes/angle brackets from the title copy.
    // (The <h1> keeps the full name, text-escaped.)
    title: String(project.name || "Project Watch report").replace(/["'<>]/g, ""),
    desc: `Project Watch risk-check report. Education and research only, not financial advice or a recommendation. Lower risk never means safe.`,
    path: `/watch/${slug}`,
    body: reportBody({
      name: project.name, chain: project.chain, summary: project.summary,
      conflicts: project.conflicts,
      // Displayed rating is capped by the checks themselves: a stored
      // "green" with missing/failed checks can never render as green.
      rating: (() => { const order = { green: 0, amber: 1, red: 2 };
        const computed = rateProject([...rowsById.entries()].map(([id, row]) => ({ check_id: id, status: row.status }))).rating;
        return order[project.rating] >= order[computed] ? project.rating : computed; })(),
      checkedLabel: fmtDate(project.checked_at), rowsById, history, fictional: false,
    }),
  });
}

async function suggestApi(request, env) {
  const input = await readJson(request);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return json({ ok: false, error: "Send the suggestion as JSON with a project name and chain." }, 400);
  }
  const v = validateSuggestion(input);
  if (!v.ok) return json({ ok: false, error: v.errors[0], errors: v.errors }, 400);

  if (!(await rateLimit(env, `suggest:${clientIp(request)}`, 5, 86400))) {
    return json({ ok: false, error: "That is enough suggestions for today — try again tomorrow." }, 429);
  }
  // Stored as a research lead only (status 'new'). Never auto-published,
  // never auto-rated. Reporter/IP are deliberately not stored.
  const stored = await safeRun(env,
    `INSERT INTO watch_suggestions (name, chain, address, link, why, source, reporter, created_at, status)
     VALUES (?, ?, ?, ?, ?, 'web', NULL, ?, 'new')`,
    v.value.name, v.value.chain, v.value.address, v.value.link, v.value.why,
    Math.floor(Date.now() / 1000));
  if (!stored) return json({ ok: false, error: "Suggestions are temporarily unavailable. Please try again later." }, 503);
  return json({
    ok: true,
    message: `Thanks — suggestion received. Suggestions are research leads, not listings, and most will not become reports. ${NFA_SHORT}`,
  }, 201);
}

// Weekly recheck stub: lists published projects whose last check is over
// 7 days old (or never recorded) so the scheduler/coordinator can queue
// them. No external calls yet — scanner integration comes later. Safe
// before the migration is applied (missing table reads as empty).
// Internal only: returns rows to the caller, publishes nothing.
export async function recheckDue(env, c, nowSecs = Math.floor(Date.now() / 1000)) {
  const cutoff = nowSecs - 7 * 86400;
  const rows = await safeAll(env,
    `SELECT id, slug, name, rating, checked_at FROM watch_projects
     WHERE status = 'published' AND (checked_at IS NULL OR checked_at < ?)
     ORDER BY checked_at ASC, id ASC LIMIT 100`, cutoff);
  if (rows.length) console.log(`watch recheck due: ${rows.length} project(s): ${rows.map((r) => String(r.slug).replace(/[^a-z0-9-]/gi, "?")).join(", ")}`);
  return rows;
}

export async function handle(request, env, c, url) {
  const path = url.pathname;
  if (path === "/api/suggest") {
    if (request.method !== "POST") return json({ ok: false, error: "Method not allowed." }, 405);
    return suggestApi(request, env);
  }
  if (path === "/watch" || path === "/watch/") {
    if (request.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);
    return deskPage(env);
  }
  if (path.startsWith("/watch/")) {
    if (request.method !== "GET") return json({ ok: false, error: "Method not allowed." }, 405);
    let slug;
    try { slug = decodeURIComponent(path.slice("/watch/".length)); } catch { return notFoundPage(); }
    if (slug.includes("/")) return notFoundPage();
    return reportPage(env, slug);
  }
  return null;
}
