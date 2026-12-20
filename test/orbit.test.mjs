// The Orbit forum first cut: pre-screen, space access, new-account limits,
// visibility, validation, and end-to-end API/page behaviour with signed
// Mini App initData against the real migrations (helpers d1()).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { harness } from "./helpers.mjs";
import { config } from "../src/bot/core.js";
import {
  handle, SPACES, screenPost, canAccess, hasLink, isNewAccount,
  isVisibleTo, validateThreadInput, validateReplyInput,
} from "../src/web/orbit.js";

const TOKEN = "123456:TEST-TOKEN-for-initdata";
const nowSecs = () => Math.floor(Date.now() / 1000);

function initData(userObj, { token = TOKEN, authDate = nowSecs() } = {}) {
  const params = new URLSearchParams({
    auth_date: String(authDate), query_id: "AAEtest", user: JSON.stringify(userObj),
  });
  const pairs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  params.set("hash", createHmac("sha256", secret).update(pairs.join("\n")).digest("hex"));
  return params.toString();
}

function setup() {
  const h = harness();
  h.env.MY_BOT_TOKEN = TOKEN;
  h.c = config(h.env); // ADMIN_IDS=1 from helpers
  h.call = (method, path, { as, body } = {}) => {
    const url = new URL(`https://x.dev${path}`);
    const headers = {};
    if (as) headers["x-telegram-init-data"] = initData(as);
    if (body) headers["content-type"] = "application/json";
    return handle(new Request(url, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
    }), h.env, h.c, url);
  };
  h.get = (path, as) => h.call("GET", path, { as });
  h.post = (path, as, body) => h.call("POST", path, { as, body });
  // Established free user (created long ago).
  h.old = (id, name = "Ada") =>
    h.env.DB.prepare("INSERT OR REPLACE INTO users (id, first_name, created_at) VALUES (?, ?, 1)")
      .bind(id, name).run();
  h.thread = async (as, over = {}) => {
    const res = await h.post("/api/orbit/threads", as, {
      space: "academy-qa", title: "How do hardware wallets work?",
      body: "Trying to understand offline signing.", ...over,
    });
    return { res, data: await res.clone().json().catch(() => ({})) };
  };
  return h;
}
const ada = { id: 10, first_name: "Ada" };
const bo = { id: 11, first_name: "Bo" };

// ---- pure: screenPost ----

test("screenPost flags shilling patterns", () => {
  for (const text of [
    "buy now before it pumps", "this is a 100x gem", "early entry here",
    "guaranteed returns, trust me", "1000x potential", "a real gem of a project",
  ]) {
    const s = screenPost(text);
    assert.equal(s.flagged, true, text);
    assert.ok(s.reasons.includes("shilling"), text);
    assert.equal(s.reject, false, text);
  }
});

test("screenPost flags DM-me promo and presale/airdrop links", () => {
  assert.ok(screenPost("DM me for the presale").reasons.includes("dm_me_promo"));
  assert.ok(screenPost("dm me https://example.xyz/join").reasons.includes("dm_me_promo"));
  assert.ok(screenPost("airdrop live at https://claim.example.xyz").reasons.includes("presale_airdrop_link"));
  assert.ok(screenPost("presale: www.example.com").reasons.includes("presale_airdrop_link"));
});

test("screenPost flags wallet solicitation but not plain discussion", () => {
  assert.ok(screenPost("send 0.5 ETH to my wallet").reasons.includes("wallet_solicitation"));
  assert.ok(screenPost(`deposit to 0x${"a".repeat(40)}`).reasons.includes("wallet_solicitation"));
  assert.equal(screenPost("how does a wallet address work?").flagged, false);
  assert.equal(screenPost("what is a presale and why is it risky?").flagged, false);
});

test("screenPost rejects seed-phrase solicitation outright", () => {
  for (const text of ["send me your seed phrase to verify", "enter your recovery phrase here", "dm your private key"]) {
    const s = screenPost(text);
    assert.equal(s.reject, true, text);
    assert.ok(s.reasons.includes("seed_phrase_solicitation"), text);
  }
  // Safety education that does not solicit stays live.
  assert.equal(screenPost("never share your seed phrase with anyone").reject, false);
});

test("screenPost leaves normal education posts alone", () => {
  assert.deepEqual(screenPost("What does slippage mean on a DEX?"),
    { flagged: false, reject: false, reasons: [] });
  assert.equal(screenPost("").flagged, false);
  assert.equal(screenPost(null).flagged, false);
});

// ---- pure: spaces / new accounts / visibility / validation ----

test("space access matrix", () => {
  assert.deepEqual(SPACES.map((s) => s.slug), [
    "start-here", "daily-spark", "academy-qa", "safety", "research-talk",
    "wins-lessons", "members-lounge", "council",
  ]);
  for (const s of SPACES.slice(0, 6)) {
    assert.equal(canAccess(s.slug, 0), true, s.slug);
    assert.equal(canAccess(s, 0), true, s.slug);
  }
  assert.equal(canAccess("members-lounge", 0), false);
  assert.equal(canAccess("members-lounge", 1), true);
  assert.equal(canAccess("council", 1), false);
  assert.equal(canAccess("council", 2), false);
  assert.equal(canAccess("council", 3), true);
  assert.equal(canAccess("council", 99), true);
  assert.equal(canAccess("nope", 99), false);
  assert.equal(canAccess(null, 99), false);
});

test("new-account rule: no row or <24h is new", () => {
  const now = 2_000_000_000;
  assert.equal(isNewAccount(null, now), true);
  assert.equal(isNewAccount({}, now), true);
  assert.equal(isNewAccount({ created_at: now - 3600 }, now), true);
  assert.equal(isNewAccount({ created_at: now - 86399 }, now), true);
  assert.equal(isNewAccount({ created_at: now - 86400 }, now), false);
  assert.equal(isNewAccount({ created_at: 1 }, now), false);
  assert.equal(hasLink("see https://example.com"), true);
  assert.equal(hasLink("join t.me/SomeChannel"), true);
  assert.equal(hasLink("no links here"), false);
});

test("visibility: live public, flagged/hidden author+admin, removed admin only", () => {
  const post = (status) => ({ status, author_id: 10 });
  assert.equal(isVisibleTo(post("live"), null), true);
  for (const status of ["flagged", "hidden"]) {
    assert.equal(isVisibleTo(post(status), null), false, status);
    assert.equal(isVisibleTo(post(status), { id: 11 }), false, status);
    assert.equal(isVisibleTo(post(status), { id: 10 }), true, status);
    assert.equal(isVisibleTo(post(status), { id: 99, admin: true }), true, status);
  }
  assert.equal(isVisibleTo(post("removed"), { id: 10 }), false);
  assert.equal(isVisibleTo(post("removed"), { id: 99, admin: true }), true);
  assert.equal(isVisibleTo(null, { id: 1, admin: true }), false);
});

test("validation bounds", () => {
  assert.equal(validateThreadInput({ space: "safety", title: "12345", body: "x" }), null);
  assert.ok(validateThreadInput({ space: "nope", title: "12345", body: "x" }));
  assert.ok(validateThreadInput({ space: "safety", title: "1234", body: "x" }));
  assert.ok(validateThreadInput({ space: "safety", title: "x".repeat(121), body: "x" }));
  assert.ok(validateThreadInput({ space: "safety", title: "12345", body: "" }));
  assert.ok(validateThreadInput({ space: "safety", title: "12345", body: "x".repeat(4001) }));
  assert.equal(validateReplyInput({ body: "ok" }), null);
  assert.ok(validateReplyInput({ body: "  " }));
  assert.ok(validateReplyInput({ body: "x".repeat(4001) }));
});

// ---- integration ----

test("anonymous can read free spaces, tier spaces 403, posting needs sign-in", async () => {
  const h = setup();
  h.old(10);
  const { data } = await h.thread(ada);
  assert.equal(data.status, "live");

  const list = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(list.threads.length, 1);
  assert.equal((await h.get("/api/orbit/threads?space=members-lounge")).status, 403);
  assert.equal((await h.get("/api/orbit/threads?space=council", ada)).status, 403);
  assert.equal((await h.get("/api/orbit/threads?space=nope")).status, 400);
  assert.equal((await h.post("/api/orbit/threads", null,
    { space: "safety", title: "Hello there", body: "hi" })).status, 401);
  assert.equal((await h.post("/api/orbit/react", null,
    { kind: "thread", id: data.id, reaction: "crown" })).status, 401);

  const spaces = await (await h.get("/api/orbit/spaces")).json();
  assert.equal(spaces.signedIn, false);
  assert.ok(!spaces.spaces.some((s) => s.slug === "council"));
});

test("member and council ranks unlock their spaces; admin sees all", async () => {
  const h = setup();
  h.member(20, "scout", "Scout"); // created_at=1 via helper
  h.member(21, "council", "Coun");
  const scout = { id: 20, first_name: "Scout" };
  const council = { id: 21, first_name: "Coun" };
  assert.equal((await h.get("/api/orbit/threads?space=members-lounge", scout)).status, 200);
  assert.equal((await h.get("/api/orbit/threads?space=council", scout)).status, 403);
  assert.equal((await h.thread(council, { space: "council", title: "Council planning thread" })).res.status, 201);
  assert.equal((await h.thread(scout, { space: "council", title: "Sneaking into council" })).res.status, 403);
  assert.equal((await h.get("/api/orbit/threads?space=council", { id: 1, first_name: "Admin" })).status, 200);
});

test("new accounts cannot start threads or post links, but can reply and react", async () => {
  const h = setup();
  h.old(10);
  const { data } = await h.thread(ada);
  const fresh = { id: 30, first_name: "Fresh" }; // no users row
  assert.equal((await h.thread(fresh)).res.status, 403);
  const linkReply = await h.post("/api/orbit/replies", fresh,
    { threadId: data.id, body: "check https://example.xyz" });
  assert.equal(linkReply.status, 403);
  const okReply = await h.post("/api/orbit/replies", fresh,
    { threadId: data.id, body: "Thanks, that helps." });
  assert.equal(okReply.status, 201);
  assert.equal((await h.post("/api/orbit/react", fresh,
    { kind: "thread", id: data.id, reaction: "fire" })).status, 200);
  // Row created an hour ago is still new.
  h.env.DB.prepare("INSERT INTO users (id, first_name, created_at) VALUES (31, 'New', ?)")
    .bind(nowSecs() - 3600).run();
  assert.equal((await h.thread({ id: 31, first_name: "New" })).res.status, 403);
});

test("flagged posts are held: author+admin only, approve publishes", async () => {
  const h = setup();
  h.old(10); h.old(11);
  const { res, data } = await h.thread(ada, {
    title: "This project discussion", body: "Honestly this looks like a gem to me",
  });
  assert.equal(res.status, 201);
  assert.equal(data.status, "flagged");

  const anon = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(anon.threads.length, 0);
  const other = await (await h.get("/api/orbit/threads?space=academy-qa", bo)).json();
  assert.equal(other.threads.length, 0);
  const mine = await (await h.get("/api/orbit/threads?space=academy-qa", ada)).json();
  assert.equal(mine.threads.length, 1);
  assert.equal((await h.get(`/api/orbit/thread?id=${data.id}`, bo)).status, 404);
  // Thread page must not leak the held title/body server-side.
  const html = await (await h.get(`/orbit/thread/${data.id}`)).text();
  assert.ok(!html.includes("gem to me"));

  const admin = { id: 1, first_name: "Admin" };
  assert.equal((await h.post("/api/orbit/moderate", bo,
    { kind: "thread", id: data.id, action: "approve" })).status, 403);
  assert.equal((await h.post("/api/orbit/moderate", admin,
    { kind: "thread", id: data.id, action: "approve" })).status, 200);
  const after = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(after.threads.length, 1);
});

test("seed-phrase solicitation is rejected and never stored", async () => {
  const h = setup();
  h.old(10);
  const { res } = await h.thread(ada, { body: "send me your seed phrase to verify your wallet" });
  assert.equal(res.status, 422);
  const n = h.env.DB.prepare("SELECT COUNT(*) AS n FROM forum_threads").first().n;
  assert.equal(n, 0);
});

test("three distinct reports auto-hide; duplicates and self-reports refused", async () => {
  const h = setup();
  h.old(10);
  const { data } = await h.thread(ada);
  assert.equal((await h.post("/api/orbit/report", ada,
    { kind: "thread", id: data.id })).status, 400); // own post
  for (const id of [41, 42]) {
    h.old(id);
    const r = await (await h.post("/api/orbit/report", { id, first_name: "R" },
      { kind: "thread", id: data.id, reason: "spam" })).json();
    assert.equal(r.hidden, false);
  }
  assert.equal((await h.post("/api/orbit/report", { id: 41, first_name: "R" },
    { kind: "thread", id: data.id })).status, 409); // duplicate
  h.old(43);
  const third = await (await h.post("/api/orbit/report", { id: 43, first_name: "R" },
    { kind: "thread", id: data.id })).json();
  assert.equal(third.hidden, true);
  const anon = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(anon.threads.length, 0);
  // Admin approve restores and wipes reports.
  await h.post("/api/orbit/moderate", { id: 1, first_name: "Admin" },
    { kind: "thread", id: data.id, action: "approve" });
  const restored = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(restored.threads.length, 1);
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) AS n FROM forum_reports").first().n, 0);
});

test("reactions toggle and switch, one per user per post", async () => {
  const h = setup();
  h.old(10); h.old(11);
  const { data } = await h.thread(ada);
  const react = (as, reaction) => h.post("/api/orbit/react", as, { kind: "thread", id: data.id, reaction });
  assert.equal((await (await react(bo, "crown")).json()).myReaction, "crown");
  assert.equal((await (await react(bo, "fire")).json()).myReaction, "fire"); // switch
  let list = await (await h.get("/api/orbit/threads?space=academy-qa", bo)).json();
  assert.deepEqual(list.threads[0].reactions, { fire: 1 });
  assert.equal(list.threads[0].myReaction, "fire");
  assert.equal((await (await react(bo, "fire")).json()).myReaction, null); // toggle off
  list = await (await h.get("/api/orbit/threads?space=academy-qa", bo)).json();
  assert.deepEqual(list.threads[0].reactions, {});
  assert.equal((await react(bo, "rocket")).status, 400);
  assert.equal((await h.post("/api/orbit/react", bo,
    { kind: "thread", id: 9999, reaction: "crown" })).status, 404);
});

test("best answer: thread author or admin only, reply must belong to thread", async () => {
  const h = setup();
  h.old(10); h.old(11);
  const { data } = await h.thread(ada);
  const reply = await (await h.post("/api/orbit/replies", bo,
    { threadId: data.id, body: "Keys stay offline; the device signs." })).json();
  assert.equal((await h.post("/api/orbit/best", bo,
    { threadId: data.id, replyId: reply.id })).status, 403);
  assert.equal((await h.post("/api/orbit/best", ada,
    { threadId: data.id, replyId: 9999 })).status, 404);
  assert.equal((await h.post("/api/orbit/best", ada,
    { threadId: data.id, replyId: reply.id })).status, 200);
  const detail = await (await h.get(`/api/orbit/thread?id=${data.id}`)).json();
  assert.equal(detail.thread.bestReplyId, reply.id);
  assert.equal(detail.replies[0].best, true);
  assert.equal((await h.post("/api/orbit/best", { id: 1, first_name: "Admin" },
    { threadId: data.id, replyId: null })).status, 200);
});

test("moderation: pin/lock/remove are admin-only; locked threads refuse replies", async () => {
  const h = setup();
  h.old(10); h.old(11);
  const { data } = await h.thread(ada);
  const admin = { id: 1, first_name: "Admin" };
  for (const action of ["pin", "lock", "remove"]) {
    assert.equal((await h.post("/api/orbit/moderate", ada,
      { kind: "thread", id: data.id, action })).status, 403, action);
  }
  await h.post("/api/orbit/moderate", admin, { kind: "thread", id: data.id, action: "pin" });
  await h.post("/api/orbit/moderate", admin, { kind: "thread", id: data.id, action: "lock" });
  assert.equal((await h.post("/api/orbit/replies", bo,
    { threadId: data.id, body: "late reply" })).status, 403);
  const list = await (await h.get("/api/orbit/threads?space=academy-qa")).json();
  assert.equal(list.threads[0].pinned, true);
  assert.equal(list.threads[0].locked, true);
  await h.post("/api/orbit/moderate", admin, { kind: "thread", id: data.id, action: "remove" });
  assert.equal((await h.get(`/api/orbit/thread?id=${data.id}`, ada)).status, 404);
  assert.equal((await h.get(`/api/orbit/thread?id=${data.id}`, admin)).status, 200);
});

test("tier-space thread cannot be reached by id without rank", async () => {
  const h = setup();
  h.member(21, "council", "Coun");
  h.old(10);
  const { data } = await h.thread({ id: 21, first_name: "Coun" },
    { space: "council", title: "Council only discussion" });
  assert.equal((await h.get(`/api/orbit/thread?id=${data.id}`, ada)).status, 403);
  assert.equal((await h.post("/api/orbit/replies", ada,
    { threadId: data.id, body: "hello council" })).status, 403);
  assert.equal((await h.post("/api/orbit/react", ada,
    { kind: "thread", id: data.id, reaction: "crown" })).status, 403);
  const html = await (await h.get(`/orbit/thread/${data.id}`)).text();
  assert.ok(!html.includes("Council only discussion"));
});

test("rate limits: 5 threads a day", async () => {
  const h = setup();
  h.old(10);
  for (let i = 0; i < 5; i++) {
    assert.equal((await h.thread(ada, { title: `Question number ${i} here` })).res.status, 201);
  }
  assert.equal((await h.thread(ada, { title: "One question too many" })).res.status, 429);
});

test("XSS: user text is escaped in server-rendered pages, links not clickable", async () => {
  const h = setup();
  h.old(10, "<script>alert(1)</script>");
  const { data } = await h.thread(
    { id: 10, first_name: "<img src=x onerror=alert(1)>" },
    { title: "<script>alert(2)</script> title", body: "line one\n\n<script>alert(3)</script> https://example.com" });
  const html = await (await h.get(`/orbit/thread/${data.id}`)).text();
  assert.ok(!html.includes("<script>alert(2)</script>"));
  assert.ok(!html.includes("<script>alert(3)</script>"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;script&gt;alert(3)&lt;/script&gt;"));
  assert.ok(!html.includes('href="https://example.com"'));
  const space = await (await h.get("/orbit/academy-qa")).text();
  assert.ok(!space.includes("<script>alert(2)</script>"));
  const index = await (await h.get("/orbit")).text();
  assert.match(index, /The Orbit forum/);
  assert.match(index, /NFA/);
  assert.ok(!index.includes("<script>alert(2)</script>"));
});

test("pre-migration: pages render empty, POSTs 503", async () => {
  const h = setup();
  h.old(10);
  for (const table of ["forum_reports", "forum_reactions", "forum_posts", "forum_threads"]) {
    h.env.DB.prepare(`DROP TABLE ${table}`).run();
  }
  assert.equal((await h.get("/orbit")).status, 200);
  assert.equal((await h.get("/orbit/safety")).status, 200);
  const list = await (await h.get("/api/orbit/threads?space=safety")).json();
  assert.deepEqual(list.threads, []);
  assert.equal((await h.thread(ada)).res.status, 503);
  assert.equal((await h.post("/api/orbit/react", ada,
    { kind: "thread", id: 1, reaction: "crown" })).status, 503);
});

test("unknown routes fall through, wrong methods refused", async () => {
  const h = setup();
  assert.equal(await h.get("/orbit/no-such-space"), null);
  assert.equal(await h.get("/elsewhere"), null);
  assert.equal((await h.call("DELETE", "/orbit")).status, 405);
  assert.equal((await h.get("/api/orbit/nope")).status, 404);
});
