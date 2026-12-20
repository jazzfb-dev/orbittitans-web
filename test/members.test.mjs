// Phase 4 web member layer: Mini App initData verification, /api/me,
// /api/archive tier gating, plus regression tests for the PR #10 premium
// audit fixes (research note tiers, roundtable announcement, reminder
// windows, price-alert delivery failure, broadcast dedupe, academy share).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { harness, user } from "./helpers.mjs";
import { config, refId } from "../src/bot/core.js";
import { verifyInitData } from "../src/web/auth.js";
import { handle, visibleNotes, escapeLike, tiersForRank, referralLink } from "../src/web/members.js";
import events from "../src/bot/premium/events.js";
import toolkit from "../src/bot/premium/toolkit.js";
import { broadcast } from "../src/bot/premium/kit.js";

const TOKEN = "123456:TEST-TOKEN-for-initdata";
const nowSecs = () => Math.floor(Date.now() / 1000);

// Builds a Telegram Mini App initData string exactly as Telegram signs it:
// secret = HMAC_SHA256("WebAppData", botToken), hash over sorted k=v lines.
function initData(userObj, { token = TOKEN, authDate = nowSecs(), tamperHash = false } = {}) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: "AAEtest",
    user: JSON.stringify(userObj),
  });
  const pairs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  let hash = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  if (tamperHash) hash = (hash[0] === "0" ? "1" : "0") + hash.slice(1);
  params.set("hash", hash);
  return params.toString();
}

function setup() {
  const h = harness();
  h.env.MY_BOT_TOKEN = TOKEN;
  h.c = config(h.env);
  h.get = (path, asUser) => {
    const headers = asUser ? { "x-telegram-init-data": initData(asUser) } : {};
    const url = new URL(`https://x.dev${path}`);
    return handle(new Request(url, { headers }), h.env, h.c, url);
  };
  h.note = (kind, title, body, tier, { posted = true, created = nowSecs() } = {}) =>
    h.env.DB.prepare(
      "INSERT INTO research_notes (kind, title, body, tier, created_at, posted_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(kind, title, body, tier, created, posted ? created : null).run();
  return h;
}

test("verifyInitData accepts a correctly signed payload", async () => {
  const u = await verifyInitData(initData({ id: 42, first_name: "Ada" }), TOKEN);
  assert.equal(u.id, 42);
});

test("verifyInitData rejects tampered hash, spoofed user id, wrong token and stale auth_date", async () => {
  assert.equal(await verifyInitData(initData({ id: 42 }, { tamperHash: true }), TOKEN), null);
  // Sign for user 42, then swap in user 1 (admin) without re-signing.
  const signed = initData({ id: 42, first_name: "Ada" });
  const spoofed = signed.replace(encodeURIComponent('"id":42'), encodeURIComponent('"id":1'));
  assert.notEqual(spoofed, signed);
  assert.equal(await verifyInitData(spoofed, TOKEN), null);
  assert.equal(await verifyInitData(initData({ id: 42 }), "999:OTHER"), null);
  assert.equal(await verifyInitData(initData({ id: 42 }, { authDate: nowSecs() - 86401 }), TOKEN), null);
  assert.equal(await verifyInitData(initData({ id: 42 }, { authDate: nowSecs() + 3600 }), TOKEN), null);
  assert.equal(await verifyInitData("", TOKEN), null);
  assert.equal(await verifyInitData("hash=zzzz", TOKEN), null);
});

test("/api/me is 401 without a verified initData header", async () => {
  const h = setup();
  assert.equal((await h.get("/api/me")).status, 401);
  const url = new URL("https://x.dev/api/me");
  const res = await handle(new Request(url, { headers: { "x-telegram-init-data": "garbage" } }), h.env, h.c, url);
  assert.equal(res.status, 401);
  assert.equal((await h.get("/api/archive")).status, 401);
});

test("/api/me returns tier, access date, bonus, invites, academy and scan allowance", async () => {
  const h = setup();
  h.member(10, "pro", "Ada");
  h.env.DB.prepare("UPDATE users SET bonus_days = 7 WHERE id = 10").run();
  h.env.DB.prepare("INSERT INTO users (id, first_name, referred_by, created_at) VALUES (11, 'Bo', 10, 1), (12, 'Cy', 10, 1)").run();
  h.env.DB.prepare("INSERT INTO payments (charge_id, user_id, tier, amount, created_at) VALUES ('c1', 11, 'scout', 250, 1)").run();
  h.env.DB.prepare("INSERT INTO academy_progress (user_id, lesson_id, completed_at) VALUES (10, 'f1', 1), (10, 'f2', 1)").run();

  const res = await h.get("/api/me", { id: 10, first_name: "Ada" });
  assert.equal(res.status, 200);
  const me = await res.json();
  assert.equal(me.tier, "pro");
  assert.equal(me.tierName, "Pro");
  assert.equal(me.member, true);
  assert.ok(me.accessUntil > nowSecs());
  assert.equal(me.bonusDays, 7);
  assert.equal(me.referral.invited, 2);
  assert.equal(me.referral.joined, 1);
  assert.equal(me.referral.bonusDaysEach, 7);
  assert.deepEqual(me.academy, { completed: 2, total: 18 });
  assert.equal(me.scan.unlimited, true);
  assert.equal(me.scan.dailyLimit, null);
  assert.match(me.nfa, /NFA/);
});

test("/api/me for a free account: no tier, 3 scans a day, bonus days waiting", async () => {
  const h = setup();
  h.env.DB.prepare("INSERT INTO users (id, first_name, bonus_days, created_at) VALUES (20, 'Free', 14, 1)").run();
  const me = await (await h.get("/api/me", { id: 20, first_name: "Free" })).json();
  assert.equal(me.tier, null);
  assert.equal(me.member, false);
  assert.equal(me.bonusDays, 14);
  assert.equal(me.scan.unlimited, false);
  assert.equal(me.scan.dailyLimit, 3);
});

test("referral link matches the bot /invite format exactly (ref_<base36 id>)", async () => {
  const h = setup();
  const me = await (await h.get("/api/me", { id: 123456789, first_name: "Ada" })).json();
  // handlers.js inviteView: t.me(c, `ref_${refCode(user.id)}`)
  assert.equal(me.referral.link, `https://t.me/ObritTitansBot?start=ref_${(123456789).toString(36)}`);
  assert.equal(refId(me.referral.code), 123456789);
  assert.equal(referralLink(h.c, 36), "https://t.me/ObritTitansBot?start=ref_10");
});

test("/api/archive gates by tier and never shows a queued brief", async () => {
  const h = setup();
  const t = nowSecs();
  h.note("brief", "Posted briefing", "scout body", "scout", { created: t - 300 });
  h.note("brief", "Queued briefing", "not yet", "scout", { posted: false, created: t - 200 });
  h.note("note", "Pro note", "pro body", "pro", { created: t - 100 });
  h.note("note", "Council note", "council body", "council", { created: t });
  h.member(30, "scout"); h.member(31, "pro"); h.member(32, "council");
  h.env.DB.prepare("INSERT INTO users (id, first_name, created_at) VALUES (33, 'Free', 1)").run();

  const titles = async (id) => {
    const res = await h.get("/api/archive", { id, first_name: "X" });
    return { status: res.status, body: await res.json() };
  };
  const free = await titles(33);
  assert.equal(free.status, 403);
  assert.equal(free.body.error, "members_only");

  const scout = await titles(30);
  assert.deepEqual(scout.body.notes.map((n) => n.title), ["Posted briefing"]);
  assert.match(scout.body.nfa, /NFA/);

  const pro = await titles(31);
  assert.deepEqual(pro.body.notes.map((n) => n.title), ["Pro note", "Posted briefing"]);

  const council = await titles(32);
  assert.deepEqual(council.body.notes.map((n) => n.title), ["Council note", "Pro note", "Posted briefing"]);
});

test("/api/archive search is parameterised: % and _ are literal, injection finds nothing", async () => {
  const h = setup();
  h.member(31, "pro");
  h.note("note", "The 100% plan", "body", "pro");
  h.note("note", "The 1000 plan", "body", "pro");
  h.note("note", "under_score", "body", "pro");
  h.note("note", "underXscore", "body", "pro");

  const search = async (q) => (await (await h.get(`/api/archive?q=${encodeURIComponent(q)}`, { id: 31 })).json()).notes.map((n) => n.title);
  assert.deepEqual(await search("100%"), ["The 100% plan"]);
  assert.deepEqual(await search("under_score"), ["under_score"]);
  assert.deepEqual(await search("' OR 1=1 --"), []);
  assert.deepEqual(await search("%"), ["The 100% plan"]);
  assert.equal((await search("plan")).length, 2);

  const briefs = await (await h.get("/api/archive?kind=brief", { id: 31 })).json();
  assert.equal(briefs.count, 0);
  const badKind = await (await h.get("/api/archive?kind=note'--", { id: 31 })).json();
  assert.equal(badKind.count, 4); // unknown kind falls back to all, never into SQL
});

test("archive titles/bodies come back as data, and the page shell contains none of them", async () => {
  const h = setup();
  h.member(31, "pro");
  h.note("note", "<script>alert(1)</script>", "<img src=x onerror=alert(2)>", "pro");
  const body = await (await h.get("/api/archive", { id: 31 })).json();
  assert.equal(body.notes[0].title, "<script>alert(1)</script>"); // client renders via textContent
  const shell = await (await h.get("/archive")).text();
  assert.ok(!shell.includes("alert(1)"));
});

test("visibleNotes / escapeLike / tiersForRank pure rules", () => {
  const rows = [
    { kind: "note", tier: "pro", posted_at: null },
    { kind: "brief", tier: "scout", posted_at: 5 },
    { kind: "brief", tier: "scout", posted_at: null },
    { kind: "note", tier: "council", posted_at: 5 },
    { kind: "note", tier: "bogus", posted_at: 5 },
  ];
  assert.equal(visibleNotes(rows, 1).length, 1);
  assert.equal(visibleNotes(rows, 2).length, 2);
  assert.equal(visibleNotes(rows, 99).length, 3);
  assert.equal(escapeLike("100%_\\"), "100\\%\\_\\\\");
  assert.deepEqual(tiersForRank(0), []);
  assert.deepEqual(tiersForRank(2), ["scout", "pro"]);
});

test("/member and /archive shells load Telegram before member.js and explain signed-out state", async () => {
  const h = setup();
  for (const path of ["/member", "/archive"]) {
    const res = await h.get(path);
    assert.equal(res.status, 200);
    const html = await res.text();
    const tgAt = html.indexOf("https://telegram.org/js/telegram-web-app.js");
    const memberAt = html.indexOf("/member.js");
    assert.ok(tgAt > -1 && memberAt > tgAt, `${path} script order`);
    assert.match(html, /Open this from Telegram/);
    assert.match(html, /NFA/);
  }
  const archive = await (await h.get("/archive")).text();
  assert.match(archive, /id="archive-q"/);
  assert.match(archive, /id="archive-kind"/);
  assert.match(archive, /id="archive-when"/);
});

test("unknown paths fall through and non-GET is refused", async () => {
  const h = setup();
  assert.equal(await h.get("/scanner"), null);
  const url = new URL("https://x.dev/api/me");
  const res = await handle(new Request(url, { method: "POST" }), h.env, h.c, url);
  assert.equal(res.status, 405);
});

// ---- PR #10 premium audit regressions -------------------------------------

test("regression: a Council-tier research note is hidden from Pro in the bot archive and note view", async () => {
  const h = setup();
  h.member(31, "pro"); h.member(32, "council");
  h.note("note", "Pro visible", "body", "pro");
  h.note("note", "Council secret", "body", "council");

  await h.dm(user(31), "/research");
  assert.match(h.last("sendMessage").text, /Pro visible/);
  assert.ok(!h.last("sendMessage").text.includes("Council secret"));
  await h.dm(user(31), "/research 2");
  assert.ok(!h.last("sendMessage").text.includes("Council secret"));
  assert.match(h.last("sendMessage").text, /higher membership tier/);

  await h.dm(user(32), "/research 2");
  assert.match(h.last("sendMessage").text, /Council secret/);
});

test("regression: roundtable is not announced in the all-tiers members group when no Council chat is linked", async () => {
  const h = setup();
  h.env.DB.prepare("INSERT INTO kv (k, v) VALUES ('members_chat', '-100111')").run();
  const d = new Date(Date.now() + 30 * 86400000);
  const stamp = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} 19:00`;
  await h.dm(user(1, "Admin"), `/event roundtable ${stamp} Founder session`);
  assert.equal(h.find("sendPhoto").filter((c) => String(c.body.chat_id) === "-100111").length, 0);
  assert.match(h.last("sendMessage").text, /no Council chat linked/);
});

test("regression: event reminders survive a missed hourly run", async () => {
  const h = setup();
  h.member(10, "scout");
  const start = nowSecs() + 23 * 3600; // the exact T-24h run was missed
  h.env.DB.prepare(
    "INSERT INTO events (id, kind, title, starts_at, link, tier, status, created_at) VALUES (1, 'ama', 'AMA', ?, 'https://t.me/+live', 'scout', 'scheduled', ?)",
  ).bind(start, nowSecs()).run();
  h.env.DB.prepare("INSERT INTO event_rsvps (event_id, user_id, created_at) VALUES (1, 10, ?)").bind(nowSecs()).run();

  await events.hourly(h.env, h.c, new Date());
  assert.ok(h.find("sendMessage").some((c) => c.body.chat_id === 10 && /TOMORROW/.test(c.body.text)));

  h.reset();
  await events.hourly(h.env, h.c, new Date((start + 1800) * 1000)); // half an hour after the start
  const soon = h.find("sendMessage").find((c) => c.body.chat_id === 10 && /STARTING SOON/.test(c.body.text));
  assert.ok(soon, "late starting-soon reminder still sent");
  assert.match(soon.body.text, /live now/);
  assert.equal(soon.body.reply_markup.inline_keyboard[0][0].url, "https://t.me/+live");
});

test("regression: a price alert whose DM fails stays active for the next check", async () => {
  const h = setup();
  h.member(10, "pro");
  h.http["coingecko"] = () => ({ bitcoin: { usd: 97000, usd_24h_change: 1 } });
  h.env.DB.prepare(
    "INSERT INTO price_alerts (user_id, symbol, direction, price, active, created_at) VALUES (10, 'btc', 'above', 90000, 1, ?)",
  ).bind(nowSecs()).run();

  h.responders.sendMessage = () => { throw new Error("telegram down"); };
  const first = await toolkit.hourly(h.env, h.c);
  assert.equal(first.fired, 0);
  assert.equal(h.env.DB.prepare("SELECT active FROM price_alerts WHERE id = 1").first().active, 1);

  delete h.responders.sendMessage;
  const second = await toolkit.hourly(h.env, h.c);
  assert.equal(second.fired, 1);
  assert.equal(h.env.DB.prepare("SELECT active FROM price_alerts WHERE id = 1").first().active, 0);
});

test("regression: broadcast dedupes recipient ids", async () => {
  const h = setup();
  const sent = await broadcast(h.env, [5, 5, 6, 6, 6], { text: "hello" });
  assert.equal(sent, 2);
  assert.equal(h.find("sendMessage").length, 2);
});

test("regression: academy share link uses the configured bot username", async () => {
  const h = setup();
  h.env.BOT_USERNAME = "OtherTitansBot";
  h.member(10, "scout");
  for (const id of ["f1", "f2", "f3", "f4", "f5", "f6"]) {
    h.env.DB.prepare("INSERT INTO academy_progress (user_id, lesson_id, completed_at) VALUES (10, ?, 1)").bind(id).run();
  }
  await h.tap(user(10), "ac:t:f");
  const share = h.last("editMessageText").reply_markup.inline_keyboard.flat().find((b) => b.url);
  assert.ok(share.url.startsWith("https://t.me/share/url?url=https://t.me/OtherTitansBot&text="), share.url);
});
