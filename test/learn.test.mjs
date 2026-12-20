// Phase 2 (Learn): academy hub/lessons, glossary, /api/live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIndex, handle, nextDrop, slugify } from "../src/web/learn.js";
import { LIBRARY } from "../src/bot/content.js";
import { NFA_SHORT } from "../src/web/layout.js";
import { d1 } from "./helpers.mjs";

const get = (path, env = {}, c = {}) =>
  handle(new Request(`https://x.dev${path}`), env, c, new URL(`https://x.dev${path}`));

// Word boundaries matter: "engagement" and "judgement" are not "gem".
// ("Guaranteed returns" appears once, in a safety lesson naming it as a
// scam pattern — that is the opposite of promotion, so it stays.)
const BANNED = /\b(gems?|100x|early[ -]entry|buy now)\b/i;
const lessons = () => buildIndex().filter((e) => e.kind !== "terms");

test("slugify is clean and predictable", () => {
  assert.equal(slugify("Wallets, simply"), "wallets-simply");
  assert.equal(slugify("Telegram Stars & TON"), "telegram-stars-and-ton");
  assert.equal(slugify("Layer-1 vs Layer-2"), "layer-1-vs-layer-2");
  assert.equal(slugify("What is DeFi?"), "what-is-defi");
  assert.equal(slugify("Reading a token's supply"), "reading-a-tokens-supply");
  assert.equal(slugify("déjà vu"), "deja-vu");
  assert.equal(slugify("  --  "), "");
  assert.equal(slugify(null), "");
});

test("index covers academy, safety, monday, research and terms", () => {
  const index = buildIndex();
  for (const kind of ["academy", "safety", "monday", "research", "terms"]) {
    assert.equal(index.filter((e) => e.kind === kind).length, LIBRARY[kind].length, kind);
  }
  for (const e of index) {
    assert.ok(e.slug && e.title && e.body, JSON.stringify(e));
    assert.match(e.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  }
});

test("slugs are unique and stable across calls", () => {
  const a = buildIndex();
  const b = buildIndex();
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map((e) => e.slug)).size, a.length);
  // Mutating a returned copy must not poison the cached index.
  a[0].slug = "tampered";
  assert.notEqual(buildIndex()[0].slug, "tampered");
});

test("no banned tip language in the surfaced library copy", () => {
  for (const e of buildIndex()) {
    assert.doesNotMatch(`${e.title} ${e.body}`, BANNED, e.slug);
  }
});

test("hub lists every lesson grouped, with search and NFA", async () => {
  const res = await get("/academy");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-learn-search/);
  assert.match(html, /src="\/learn\.js"/);
  assert.ok(html.includes(NFA_SHORT));
  for (const e of lessons()) assert.ok(html.includes(`href="/academy/${e.slug}"`), e.slug);
  for (const heading of ["Academy lessons", "Safety checks", "Monday Orbit explainers", "Research Desk explainers"]) {
    assert.ok(html.includes(heading), heading);
  }
});

test("every lesson page renders with share links, NFA and prev/next", async () => {
  const all = lessons();
  for (const [i, e] of all.entries()) {
    const res = await get(`/academy/${e.slug}`);
    assert.equal(res.status, 200, e.slug);
    const html = await res.text();
    assert.ok(html.includes(NFA_SHORT), e.slug);
    assert.match(html, /t\.me\/share\/url\?url=/, e.slug);
    assert.match(html, /twitter\.com\/intent\/tweet/, e.slug);
    assert.match(html, /wa\.me\/\?text=/, e.slug);
    assert.match(html, /data-copy="https:\/\/orbittitans-web\.jazzfb645\.workers\.dev\/academy\//, e.slug);
    assert.match(html, /property="og:type" content="article"/, e.slug);
    assert.ok(html.includes("https://t.me/OrbitTitans_Intel"), e.slug);
    assert.ok(html.includes("https://t.me/OrbitVault_web"), e.slug);
    if (i > 0) assert.ok(html.includes(`href="/academy/${all[i - 1].slug}"`), `${e.slug} prev`);
    if (i < all.length - 1) assert.ok(html.includes(`href="/academy/${all[i + 1].slug}"`), `${e.slug} next`);
  }
});

test("HTML is escaped in titles, bodies and reflected slugs", async () => {
  const hub = await (await get("/academy")).text();
  assert.ok(hub.includes("Telegram Stars &amp; TON"));
  assert.ok(!hub.includes("Telegram Stars & TON"));
  const res = await get("/academy/%3Cscript%3Ealert(1)%3C%2Fscript%3E");
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.ok(html.includes("&lt;script&gt;alert(1)"));
  assert.ok(!html.includes("<script>alert"));
});

test("unknown slug 404s with a way back; unknown paths fall through", async () => {
  const res = await get("/academy/no-such-lesson");
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /Lesson not found/);
  assert.ok(html.includes('href="/academy"'));
  assert.equal(await get("/scanner"), null);
  assert.equal(await get("/"), null);
  // A glossary term is not a lesson page.
  const term = buildIndex().find((e) => e.kind === "terms");
  assert.equal((await get(`/academy/${term.slug}`)).status, 404);
});

test("trailing slash redirects to the canonical path", async () => {
  const res = await get("/academy/");
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "/academy");
  const lesson = await get(`/academy/${lessons()[0].slug}/`);
  assert.equal(lesson.status, 301);
  assert.equal(lesson.headers.get("location"), `/academy/${lessons()[0].slug}`);
});

test("glossary lists all terms A-Z with search and NFA", async () => {
  const res = await get("/glossary");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /data-learn-search/);
  assert.ok(html.includes(NFA_SHORT));
  const terms = buildIndex().filter((e) => e.kind === "terms");
  const positions = [...terms]
    .sort((a, b) => a.title.localeCompare(b.title, "en"))
    .map((e) => html.indexOf(`id="${e.slug}"`));
  assert.ok(positions.every((p) => p >= 0), "every term anchored");
  assert.deepEqual(positions, [...positions].sort((x, y) => x - y), "A-Z order");
});

test("no banned language in rendered academy or glossary HTML", async () => {
  const pages = ["/academy", "/glossary", ...lessons().map((e) => `/academy/${e.slug}`)];
  for (const path of pages) {
    const html = await (await get(path)).text();
    assert.doesNotMatch(html, BANNED, path);
  }
});

test("non-GET on learn routes is 405", async () => {
  const res = await handle(
    new Request("https://x.dev/academy", { method: "POST" }), {}, {},
    new URL("https://x.dev/academy"));
  assert.equal(res.status, 405);
});

test("/api/live degrades gracefully with no DB and leaks no quiz answer", async () => {
  const res = await get("/api/live", {});
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /max-age=60/);
  const data = await res.json();
  assert.equal(data.latestPost, null);
  assert.equal(typeof data.quiz.question, "string");
  assert.ok(data.quiz.question.length > 0);
  assert.equal(data.quiz.options.length, 4);
  assert.ok(!("correct" in data.quiz) && !("explanation" in data.quiz));
  assert.ok(["spark", "feature", "quiz", "vault"].includes(data.nextDrop.slot));
  assert.ok(new Date(data.nextDrop.at) > new Date(Date.now() - 60000));
  assert.equal(data.channel, "https://t.me/OrbitTitans_Intel");
});

test("/api/live survives a broken DB", async () => {
  const env = { DB: { prepare() { throw new Error("no table"); } } };
  const res = await get("/api/live", env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).latestPost, null);
});

test("/api/live returns the latest channel post with its link", async () => {
  const env = { DB: d1() };
  const ins = (slot, kind, title, chat, mid, at) => env.DB.prepare(
    "INSERT INTO posts (slot, kind, title, chat, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(slot, kind, title, chat, mid, at).run();
  ins("2026-12-20:channel", "academy", "Gas fees", "@OrbitTitans_Intel", 41, 1000);
  ins("2026-12-21:channel", "monday", "Stars &amp; TON", "@OrbitTitans_Intel", 42, 2000);
  ins("2026-12-21:quiz", "quiz", null, null, null, 3000); // in-flight claim, must be skipped
  const data = await (await get("/api/live", env)).json();
  assert.equal(data.latestPost.title, "Stars & TON"); // stored escaped, served plain
  assert.equal(data.latestPost.kind, "monday");
  assert.equal(data.latestPost.created_at, 2000);
  assert.equal(data.latestPost.url, "https://t.me/OrbitTitans_Intel/42");
});

test("nextDrop follows the UK timetable", () => {
  // Mon 21 Dec 2026, 12:00 London (GMT in winter) -> 13:00 Monday Orbit.
  const mon = nextDrop(new Date("2026-12-21T12:00:00Z"));
  assert.deepEqual([mon.slot, mon.kind, mon.ukTime], ["feature", "monday", "13:00"]);
  // Same day 13:30 -> 17:00 quiz.
  assert.equal(nextDrop(new Date("2026-12-21T13:30:00Z")).slot, "quiz");
  // Sat 26 Dec 2026, 09:00 -> weekend spark at 10:00, feature kind terms at 14:00.
  const sat = nextDrop(new Date("2026-12-26T09:00:00Z"));
  assert.deepEqual([sat.slot, sat.ukTime], ["spark", "10:00"]);
  assert.equal(nextDrop(new Date("2026-12-26T11:00:00Z")).kind, "terms");
  // After the last weekday slot, rolls to next morning's spark.
  const late = nextDrop(new Date("2026-12-21T20:00:00Z"));
  assert.deepEqual([late.slot, late.ukDay, late.ukTime], ["spark", "2026-12-22", "08:00"]);
});
