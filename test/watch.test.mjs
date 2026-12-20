import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, d1, user } from "./helpers.mjs";
import { CHECKS, HARD_CHECK_IDS, rateProject, validateSuggestion } from "../src/web/watch-core.js";
import { handle, isWatchLive, recheckDue } from "../src/web/watch.js";
import { suggestCommand } from "../src/bot/suggest.js";

const all = (status) => CHECKS.map((c) => ({ check_id: c.id, status }));
const withStatuses = (overrides) =>
  CHECKS.map((c) => ({ check_id: c.id, status: overrides[c.id] || "pass" }));

/* ---------- rating logic ---------- */

test("12 checks, hard fails are 2, 3, 4, 11", () => {
  assert.equal(CHECKS.length, 12);
  assert.deepEqual(HARD_CHECK_IDS, [2, 3, 4, 11]);
});

test("rating table: green / amber / red / hard fail / unknowns", () => {
  // Green: all hard pass, >= 9/12.
  assert.equal(rateProject(all("pass")).rating, "green");
  assert.equal(rateProject(withStatuses({ 1: "fail", 5: "fail", 6: "fail" })).rating, "green"); // 9/12
  assert.equal(rateProject(withStatuses({ 1: "unknown", 5: "unknown", 6: "unknown" })).rating, "green"); // unknowns = misses, still 9

  // Amber: hard pass, 8/12 (miss 4).
  const amber = rateProject(withStatuses({ 1: "fail", 5: "fail", 6: "unknown", 12: "unknown" }));
  assert.equal(amber.rating, "amber");
  assert.equal(amber.passes, 8);
  assert.equal(amber.fails, 2);
  assert.equal(amber.unknowns, 2); // flagged separately from fails
  assert.deepEqual(amber.unknownIds, [6, 12]);

  // Red: 5+ missed even with hard checks passing.
  assert.equal(rateProject(withStatuses({ 1: "fail", 5: "fail", 6: "fail", 7: "fail", 8: "fail" })).rating, "red");
  assert.equal(rateProject(all("unknown")).rating, "red");
  assert.equal(rateProject([]).rating, "red"); // nothing checked = nothing passed
  assert.equal(rateProject(null).rating, "red");

  // Red: any hard fail caps the rating, however good the rest is.
  for (const id of HARD_CHECK_IDS) {
    const r = rateProject(withStatuses({ [id]: "fail" }));
    assert.equal(r.rating, "red", `hard fail ${id}`);
    assert.deepEqual(r.hardFails, [id]);
    assert.equal(r.passes, 11);
  }
  // A hard check not shown to pass (unknown) also caps at red.
  const hardUnknown = rateProject(withStatuses({ 4: "unknown" }));
  assert.equal(hardUnknown.rating, "red");
  assert.deepEqual(hardUnknown.hardUnknowns, [4]);
  assert.deepEqual(hardUnknown.hardFails, []);
});

test("rating input shapes and worst-status-wins", () => {
  assert.equal(rateProject({ 1: "pass", 2: "pass", 3: "pass", 4: "pass", 5: "pass", 6: "pass", 7: "pass", 8: "pass", 11: "pass" }).rating, "green");
  assert.equal(rateProject(Array(12).fill("pass")).rating, "green");
  // A later "pass" cannot average away an earlier hard fail.
  const dup = rateProject([...all("pass"), { check_id: 2, status: "fail" }]);
  assert.equal(dup.rating, "red");
  // Garbage statuses are unknown, never passes.
  assert.equal(rateProject(withStatuses({ 1: "definitely" })).unknowns, 1);
});

/* ---------- suggestion validation ---------- */

const SEED = "legal winner thank year wave sausage worth useful legal winner thank yellow";

test("validateSuggestion accepts a clean suggestion and normalises it", () => {
  const v = validateSuggestion({
    name: "  Some   Project ", chain: "Some Chain",
    address: "0x1234567890abcdef1234567890abcdef12345678",
    link: "https://example.com/project", why: "Worth a look because the docs are clear.",
  });
  assert.equal(v.ok, true);
  assert.equal(v.value.name, "Some Project");
  assert.equal(v.value.link, "https://example.com/project");
  const minimal = validateSuggestion({ name: "Some Project", chain: "Some Chain" });
  assert.deepEqual(minimal.value, { name: "Some Project", chain: "Some Chain", address: null, link: null, why: null });
});

test("validateSuggestion rejects dangerous links", () => {
  for (const link of [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>",
    "//evil.example/x", "https://user:pass@example.com/", "ftp://example.com/",
    "example.com/no-scheme", "https://exa mple.com/",
  ]) {
    const v = validateSuggestion({ name: "Some Project", chain: "Some Chain", link });
    assert.equal(v.ok, false, link);
  }
});

test("validateSuggestion rejects seed phrases and private keys without echoing them", () => {
  for (const input of [
    { name: "Some Project", chain: "Some Chain", why: SEED },
    { name: SEED, chain: "Some Chain" },
    { name: "Some Project", chain: "Some Chain", why: `my seed phrase is ${SEED}` },
    { name: "Some Project", chain: "Some Chain", why: "private key: " + "ab".repeat(32) },
    { name: "Some Project", chain: "Some Chain", why: "0x" + "cd".repeat(32) },
    { name: "Some Project", chain: "Some Chain", why: SEED.split(" ").join(", ") }, // comma-separated seed
    { name: "Some Project", chain: "Some Chain", why: SEED.split(" ").join("-") },
  ]) {
    const v = validateSuggestion(input);
    assert.equal(v.ok, false, JSON.stringify(input).slice(0, 60));
    assert.ok(!v.errors.join(" ").includes("sausage"), "error must not echo the secret");
    assert.ok(!v.errors.join(" ").includes("abab"), "error must not echo the secret");
  }
});

test("validateSuggestion enforces lengths and shape", () => {
  assert.equal(validateSuggestion(null).ok, false);
  assert.equal(validateSuggestion({ chain: "Some Chain" }).ok, false);
  assert.equal(validateSuggestion({ name: "Some Project" }).ok, false); // chain required
  assert.equal(validateSuggestion({ name: "x".repeat(81), chain: "Some Chain" }).ok, false);
  assert.equal(validateSuggestion({ name: "<script>1</script>", chain: "Some Chain" }).ok, false);
  assert.equal(validateSuggestion({ name: "Some Project", chain: "Some Chain", address: "has spaces in it" }).ok, false);
  assert.equal(validateSuggestion({ name: "Some Project", chain: "Some Chain", why: "y".repeat(501) }).ok, false);
});

/* ---------- web desk, example and the WATCH_LIVE gate ---------- */

const get = (env, path) => handle(new Request(`https://x.dev${path}`), env, {}, new URL(`https://x.dev${path}`));

test("isWatchLive: only the exact string '1' opens the gate", () => {
  assert.equal(isWatchLive({ WATCH_LIVE: "1" }), true);
  for (const v of [undefined, "", "0", "true", "yes", 1, true]) {
    assert.equal(isWatchLive({ WATCH_LIVE: v }), false, String(v));
  }
  assert.equal(isWatchLive({}), false);
  assert.equal(isWatchLive(undefined), false);
});

test("GET /watch is coming-soon with fictional example, NFA and no real projects", async () => {
  const res = await get({ DB: d1() }, "/watch");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /coming soon/i);
  assert.match(html, /No live reports are published yet/);
  assert.match(html, /Example Token — fictional, for illustration only/);
  assert.match(html, /NFA\. Education and research only, not financial advice/);
  assert.match(html, /lower risk never means safe/i);
  assert.match(html, /no paid placements/i);
  assert.match(html, /publish reds and failures too/i);
  assert.match(html, /id="suggest-form"/);
  assert.match(html, /src="\/watch\.js"/);
  for (const c of CHECKS) assert.ok(html.includes(c.title.replace(/&/g, "&amp;")), c.title);
  // No real project names, no picks language, no trading links.
  assert.doesNotMatch(html, /\b(bitcoin|ethereum|solana|dogecoin|shiba|pepe|cardano|xrp)\b/i);
  assert.doesNotMatch(html, /\b(gem|100x|early entry|presale|price target|buy now|swap now)\b/i);
});

test("GET /watch/example-token is watermarked fictional throughout", async () => {
  const res = await get({}, "/watch/example-token"); // works with no DB at all
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>Example Token — fictional, for illustration only/);
  assert.match(html, /FICTIONAL EXAMPLE/);
  assert.match(html, /does not exist/);
  assert.match(html, /Illustrative rating: Amber/);
  assert.match(html, /Conflicts:/);
  assert.match(html, /Rating history/);
  assert.match(html, /NFA/);
  assert.doesNotMatch(html, /href="https?:\/\/(?!t\.me|fonts\.|orbittitans-web\.)/); // no external evidence/trading links
});

function seedProject(DB, { slug = "hidden-one", name = "Hidden One", status = "published", rating = "green", checked_at = 1700000000 } = {}) {
  DB.prepare("INSERT INTO watch_projects (slug, name, chain, summary, rating, status, conflicts, checked_at, created_at) VALUES (?, ?, 'Some Chain', 'Summary <b>x</b>', ?, ?, 'Conflicts: none declared.', ?, 1)")
    .bind(slug, name, rating, status, checked_at).run();
  return DB.prepare("SELECT id FROM watch_projects WHERE slug = ?").bind(slug).first().id;
}

test("gate: published row is hidden while WATCH_LIVE is unset, shown when '1'", async () => {
  const DB = d1();
  const id = seedProject(DB);
  DB.prepare("INSERT INTO watch_checks (project_id, check_id, status, evidence_url, note) VALUES (?, 1, 'pass', 'https://example.com/proof', 'Verified <script>alert(1)</script>')").bind(id).run();
  DB.prepare("INSERT INTO watch_checks (project_id, check_id, status, evidence_url, note) VALUES (?, 2, 'pass', 'javascript:alert(1)', 'bad link')").bind(id).run();
  DB.prepare("INSERT INTO watch_history (project_id, old_rating, new_rating, reason, created_at) VALUES (?, 'amber', 'green', 'Audit published', 1700000000)").bind(id).run();
  seedProject(DB, { slug: "draft-one", name: "Draft One", status: "draft" });

  // Gate off: desk lists nothing real, report 404s — row existing changes nothing.
  let html = await (await get({ DB }, "/watch")).text();
  assert.doesNotMatch(html, /Hidden One|hidden-one|Draft One/);
  assert.equal((await get({ DB }, "/watch/hidden-one")).status, 404);
  assert.equal((await get({ DB, WATCH_LIVE: "true" }, "/watch/hidden-one")).status, 404);

  // Gate on: published listed + readable, draft still hidden.
  const live = { DB, WATCH_LIVE: "1" };
  html = await (await get(live, "/watch")).text();
  assert.match(html, /Hidden One/);
  assert.doesNotMatch(html, /Draft One/);

  const res = await get(live, "/watch/hidden-one");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  html = await res.text();
  assert.match(html, /Hidden One/);
  assert.match(html, /Conflicts: none declared/);
  assert.match(html, /last checked 14 Nov 2023/);
  assert.match(html, /amber → green — Audit published/);
  assert.match(html, /href="https:\/\/example\.com\/proof" target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /javascript:/); // evidence URL scheme enforced at render
  assert.doesNotMatch(html, /<script>alert/); // notes/summary escaped
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /NFA/);

  assert.equal((await get(live, "/watch/draft-one")).status, 404);
  assert.equal((await get(live, "/watch/nope")).status, 404);
  assert.equal((await get(live, "/watch/%2e%2e%2fetc")).status, 404);
  assert.equal(await get(live, "/scanner"), null); // not our route
});

test("report title cannot break out of meta attributes via quotes in the name", async () => {
  const DB = d1();
  seedProject(DB, { slug: "quotey", name: 'Evil" http-equiv="refresh' });
  const html = await (await get({ DB, WATCH_LIVE: "1" }, "/watch/quotey")).text();
  assert.doesNotMatch(html, /content="Evil" http-equiv/);
  assert.match(html, /<h1>Evil&quot; http-equiv=&quot;refresh<\/h1>/); // full name kept, escaped incl. quotes
});

/* ---------- suggestion API ---------- */

const postSuggest = (env, body, ip = "203.0.113.9") => handle(
  new Request("https://x.dev/api/suggest", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  }), env, {}, new URL("https://x.dev/api/suggest"));

test("POST /api/suggest stores a lead as 'new', never publishes", async () => {
  const DB = d1();
  const res = await postSuggest({ DB }, { name: "Some Project", chain: "Some Chain", link: "https://example.com" });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.message, /research leads, not listings/);
  assert.match(body.message, /NFA/);
  const row = DB.prepare("SELECT * FROM watch_suggestions").first();
  assert.equal(row.status, "new");
  assert.equal(row.source, "web");
  assert.equal(row.reporter, null);
  assert.equal(DB.prepare("SELECT COUNT(*) AS n FROM watch_projects").first().n, 0);
});

test("POST /api/suggest rejects bad input and rate-limits 5/day/IP", async () => {
  const DB = d1();
  assert.equal((await postSuggest({ DB }, { name: "Some Project", chain: "Some Chain", link: "javascript:alert(1)" })).status, 400);
  assert.equal((await postSuggest({ DB }, { name: "Some Project", chain: "Some Chain", why: SEED })).status, 400);
  assert.equal(DB.prepare("SELECT COUNT(*) AS n FROM watch_suggestions").first().n, 0);

  for (let i = 0; i < 5; i++) {
    assert.equal((await postSuggest({ DB }, { name: `Project ${i}`, chain: "Some Chain" })).status, 201);
  }
  assert.equal((await postSuggest({ DB }, { name: "Project Six", chain: "Some Chain" })).status, 429);
  // A different IP is unaffected.
  assert.equal((await postSuggest({ DB }, { name: "Other Project", chain: "Some Chain" }, "198.51.100.4")).status, 201);
});

/* ---------- recheck stub ---------- */

test("recheckDue lists published projects checked over 7 days ago, safe without tables", async () => {
  const DB = d1();
  const nowSecs = 1800000000;
  seedProject(DB, { slug: "stale-one", name: "Stale One", checked_at: nowSecs - 8 * 86400 });
  seedProject(DB, { slug: "fresh-one", name: "Fresh One", checked_at: nowSecs - 86400 });
  seedProject(DB, { slug: "stale-draft", name: "Stale Draft", status: "draft", checked_at: nowSecs - 30 * 86400 });
  const due = await recheckDue({ DB }, {}, nowSecs);
  assert.deepEqual(due.map((r) => r.slug), ["stale-one"]);
  assert.deepEqual(await recheckDue({}, {}, nowSecs), []);
  assert.deepEqual(await recheckDue({ DB: { prepare() { throw new Error("no table"); } } }, {}, nowSecs), []);
});

/* ---------- bot /suggest ---------- */

test("bot /suggest stores a lead, replies with NFA, rate-limits per user", async () => {
  const h = harness();
  const m = { message_id: 1, from: user(7), chat: { id: 7, type: "private" } };
  await suggestCommand(h.env, {}, m, "Some Project https://example.com/project");
  let reply = h.last("sendMessage");
  assert.match(reply.text, /suggestion received: <b>Some Project<\/b>/);
  assert.match(reply.text, /research leads, not listings/);
  assert.match(reply.text, /NFA · education only/);
  const row = h.env.DB.prepare("SELECT * FROM watch_suggestions").first();
  assert.equal(row.source, "telegram");
  assert.equal(row.reporter, "7");
  assert.equal(row.status, "new");
  assert.equal(row.link, "https://example.com/project");

  // Name is escaped in the reply (angle brackets are rejected outright).
  await suggestCommand(h.env, {}, m, "Tom & Jerry Project");
  assert.match(h.last("sendMessage").text, /Tom &amp; Jerry Project/);

  // javascript: link and seed phrase are refused, not stored, not echoed.
  const before = h.env.DB.prepare("SELECT COUNT(*) AS n FROM watch_suggestions").first().n;
  await suggestCommand(h.env, {}, m, "Some Project javascript:alert(1)");
  assert.doesNotMatch(h.last("sendMessage").text, /suggestion received/);
  await suggestCommand(h.env, {}, { ...m, from: user(8) }, SEED);
  assert.doesNotMatch(h.last("sendMessage").text, /sausage/);
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) AS n FROM watch_suggestions").first().n, before);

  // Usage when empty.
  await suggestCommand(h.env, {}, m, "");
  assert.match(h.last("sendMessage").text, /\/suggest Project name/);

  // 5/day per user (user 7 already used 2).
  for (let i = 0; i < 3; i++) await suggestCommand(h.env, {}, m, `Another Project ${i}`);
  await suggestCommand(h.env, {}, m, "One Too Many");
  assert.match(h.last("sendMessage").text, /enough suggestions for today/);
});
