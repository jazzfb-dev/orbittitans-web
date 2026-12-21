// The Orbit forum: rules (pre-screen, markdown, limits), the HTTP API with
// Mini App sign-in, moderation (reports -> held -> bot buttons), search,
// gated spaces, images, OIDC id_token checks and the live chat object.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, createSign } from "node:crypto";
import { harness } from "./helpers.mjs";
import worker from "../src/worker.js";
import { prescreen, renderMarkdown, cleanTags, isNewMember, ftsQuery, impersonates, SPACE, canStartThread } from "../src/web/forum-core.js";
import { verifyIdToken, _resetJwks, safeNext, viewerFromChatTicket } from "../src/web/forum-auth.js";
import { OrbitChat } from "../src/web/forum-chat.js";

const TOKEN = "123456:TEST-TOKEN-for-forum";
const nowSecs = () => Math.floor(Date.now() / 1000);

function initData(userObj, token = TOKEN) {
  const params = new URLSearchParams({ auth_date: String(nowSecs()), query_id: "AAEtest", user: JSON.stringify(userObj) });
  const pairs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  params.set("hash", createHmac("sha256", secret).update(pairs.join("\n")).digest("hex"));
  return params.toString();
}

const ADMIN = { id: 1, first_name: "Jazz" };
const OLD = { id: 50, first_name: "Olive", username: "olive" };
const NEWBIE = { id: 60, first_name: "Nia" };
const R = [{ id: 71, first_name: "R1" }, { id: 72, first_name: "R2" }, { id: 73, first_name: "R3" }];

function setup() {
  const h = harness();
  h.env.MY_BOT_TOKEN = TOKEN;
  h.req = (method, path, asUser, body, extra = {}) => {
    const headers = { "x-orbit": "1", origin: "https://x.dev", ...(asUser ? { "x-telegram-init-data": initData(asUser) } : {}), ...extra };
    let payload;
    if (body instanceof Uint8Array) { payload = body; headers["content-type"] = "image/png"; }
    else if (body) { payload = JSON.stringify(body); headers["content-type"] = "application/json"; }
    return worker.fetch(new Request(`https://x.dev${path}`, { method, headers, body: payload }), h.env, h.ctx);
  };
  h.post = async (path, asUser, body, extra) => { const r = await h.req("POST", path, asUser, body, extra); return { status: r.status, ...(await r.json()) }; };
  h.page = async (path, asUser) => { const r = await h.req("GET", path, asUser); return { status: r.status, html: await r.text(), headers: r.headers }; };
  // Make a user "old" (past the 24h new-member window).
  h.age = (u) => h.env.DB.prepare("UPDATE orbit_profiles SET joined_at = ? WHERE user_id = ?").bind(nowSecs() - 3 * 86400, u.id).run();
  h.join = async (u) => { await h.post("/api/orbit/react", u, {}); }; // any signed call creates the profile
  return h;
}

// ---- pure rules ------------------------------------------------------------------

test("prescreen blocks the common scam openers and allows normal talk", () => {
  assert.match(prescreen("send to 0x52908400098527886E0F7030069857D2E4169EE7 now"), /addresses/);
  assert.match(prescreen("DM me for the private group"), /DM me/);
  assert.match(prescreen("check your dms bro"), /DM me/);
  assert.match(prescreen("Presale is live https://scam.xyz/claim"), /Presale/);
  assert.match(prescreen("enter your seed phrase to verify the wallet"), /seed phrase/);
  assert.match(prescreen("abandon ability able about above absent absorb abstract absurd abuse access accident"), /seed phrase/);
  assert.match(prescreen("Lost funds? Our recovery expert can help"), /recovery/);
  assert.equal(prescreen("What is a presale and why are they risky?"), null); // no link: education is fine
  assert.equal(prescreen("How do I keep my seed phrase safe offline?"), null);
  assert.equal(prescreen("Read https://ethereum.org/en/developers/docs/ for the basics"), null);
  assert.match(prescreen("buy $XYZ now, trust me"), /buy or sell/);
  assert.equal(prescreen("How do I buy my first hardware wallet safely?"), null);
  assert.equal(prescreen("DM me", { isTeam: true }), null);
});

test("markdown is escaped first and only allows safe formatting and http(s) links", () => {
  const html = renderMarkdown("<script>alert(1)</script> **bold** [x](javascript:alert(1)) [ok](https://a.dev/p?q=1&r=2) `<b>`");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(!/href="javascript/i.test(html));
  assert.ok(html.includes('href="https://a.dev/p?q=1&amp;r=2" rel="nofollow ugc noopener" target="_blank"'));
  assert.ok(html.includes("<code>&lt;b&gt;</code>"));
  assert.ok(!renderMarkdown('[a](https://x.dev/" onmouseover="x)').includes('" onmouseover'));
  assert.equal(renderMarkdown("> quoted\n- one\n- two"), "<blockquote>quoted</blockquote>\n<ul><li>one</li><li>two</li></ul>");
});

test("tags, new member window, search query, impersonation, next-path rules", () => {
  assert.deepEqual(cleanTags("DeFi, wallets ,defi,<b>,a,b"), ["defi", "wallets", "b"]);
  assert.equal(isNewMember({ joined_at: nowSecs() - 3600 }, 0, nowSecs()), true);
  assert.equal(isNewMember({ joined_at: nowSecs() - 90000 }, 0, nowSecs()), false);
  assert.equal(isNewMember({ joined_at: nowSecs() }, 1, nowSecs()), false); // members are trusted
  assert.equal(ftsQuery('rug "pull" OR x*'), '"rug"* "pull"* "or"*');
  assert.equal(ftsQuery("!!"), "");
  assert.equal(impersonates("OrbitTitans Support", false), true);
  assert.equal(impersonates("Ada", false), false);
  assert.equal(safeNext("https://evil.dev"), "/orbit");
  assert.equal(safeNext("//evil.dev"), "/orbit");
  assert.equal(safeNext("/orbit/t/5"), "/orbit/t/5");
  assert.equal(canStartThread(SPACE["start-here"], 3), false);
  assert.equal(canStartThread(SPACE["start-here"], 99), true);
});

// ---- API ----------------------------------------------------------------------------

test("pages render for signed-out visitors with the forum nav, COOP and CSP", async () => {
  const h = setup();
  const home = await h.page("/orbit");
  assert.equal(home.status, 200);
  assert.ok(home.html.includes("<h1>The Orbit</h1>"));
  assert.ok(home.html.includes('href="/orbit" aria-current="page">Forum'));
  assert.equal(home.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
  assert.equal(home.headers.get("cache-control"), "private, no-store");
  assert.match(home.headers.get("content-security-policy"), /img-src 'self' data: blob:/);
  assert.ok(!home.html.includes("Log in with Telegram"), "no web login button until TG_CLIENT_ID/SECRET are set");
  assert.equal((await h.page("/orbit/s/research")).status, 200);
  assert.equal((await h.page("/orbit/s/nope")).status, 404);
  assert.equal((await h.page("/orbit/t/999")).status, 404);
  const lounge = await h.page("/orbit/s/lounge");
  assert.equal(lounge.status, 401);
  h.env.TG_CLIENT_ID = "123456"; h.env.TG_CLIENT_SECRET = "sec";
  assert.ok((await h.page("/orbit")).html.includes("Log in with Telegram"));
});

test("mutations need the same-origin header and a signed-in Telegram user", async () => {
  const h = setup();
  assert.equal((await h.post("/api/orbit/thread", OLD, { space: "research" }, { "x-orbit": "0" })).status, 403);
  assert.equal((await h.post("/api/orbit/thread", OLD, { space: "research" }, { origin: "https://evil.dev" })).status, 403);
  assert.equal((await h.post("/api/orbit/thread", null, { space: "research" })).status, 401);
  const forged = await worker.fetch(new Request("https://x.dev/api/orbit/thread", { method: "POST", headers: { "x-orbit": "1", "x-telegram-init-data": initData(OLD, "wrong-token") }, body: "{}" }), h.env, h.ctx);
  assert.equal(forged.status, 401);
});

test("threads, replies, reactions, best answer and helpful score", async () => {
  const h = setup();
  await h.join(OLD); await h.age(OLD);
  await h.join(NEWBIE);

  const bad = await h.post("/api/orbit/thread", OLD, { space: "research", title: "Hi", body: "x" });
  assert.equal(bad.error, "bad_title");
  const t = await h.post("/api/orbit/thread", OLD, { space: "research", title: "How do you read a token unlock schedule?", body: "Looking for a **simple** method.", tags: "Tokenomics, unlocks" });
  assert.equal(t.ok, true);
  assert.match(t.url, /^\/orbit\/t\/\d+$/);

  // New members: replies yes, threads and links no.
  assert.equal((await h.post("/api/orbit/thread", NEWBIE, { space: "research", title: "My first thread here", body: "hello" })).error, "new_member");
  assert.equal((await h.post("/api/orbit/reply", NEWBIE, { threadId: t.threadId, body: "see https://example.com" })).error, "new_member_links");
  const r = await h.post("/api/orbit/reply", NEWBIE, { threadId: t.threadId, body: "Check the vesting table in the docs, then the cliff dates." });
  assert.equal(r.ok, true);
  assert.equal((await h.post("/api/orbit/reply", NEWBIE, { threadId: t.threadId, body: "DM me for help" })).error, "blocked");

  // Reactions toggle; no self reactions; helpful counts once.
  assert.equal((await h.post("/api/orbit/react", NEWBIE, { postId: r.postId, kind: "helpful" })).error, "own_post");
  assert.deepEqual(await h.post("/api/orbit/react", OLD, { postId: r.postId, kind: "helpful" }).then((x) => [x.on, x.count]), [true, 1]);
  assert.equal((await h.post("/api/orbit/react", OLD, { postId: r.postId, kind: "downvote" })).status, 404);

  // Only the asker (or team) marks the best answer: +3 helpful.
  assert.equal((await h.post("/api/orbit/best", NEWBIE, { threadId: t.threadId, postId: r.postId })).status, 403);
  assert.equal((await h.post("/api/orbit/best", OLD, { threadId: t.threadId, postId: r.postId })).best, r.postId);
  const prof = h.env.DB.prepare("SELECT helpful FROM orbit_profiles WHERE user_id = ?").bind(NEWBIE.id).first();
  assert.equal(prof.helpful, 4);

  const page = await h.page(`/orbit/t/${t.threadId}`, OLD);
  assert.ok(page.html.includes("<strong>simple</strong>"));
  assert.ok(page.html.includes("✅ Best answer"));
  assert.ok(page.html.includes("#tokenomics"));
  assert.ok(page.html.includes('aria-pressed="true"'));
  assert.ok(page.html.includes("Share thread"));
  const space = await h.page("/orbit/s/research");
  assert.ok(space.html.includes("How do you read a token unlock schedule?"));
  assert.ok(space.html.includes("1 reply"));
  const profile = await h.page(`/orbit/u/${NEWBIE.id}`);
  assert.ok(profile.html.includes("<strong>4</strong><span class=\"muted\">helpful</span>"));
});

test("search finds titles and replies, and never shows gated or hidden posts", async () => {
  const h = setup();
  h.member(OLD.id, "scout", "Olive");
  await h.join(OLD);
  await h.post("/api/orbit/thread", OLD, { space: "safety", title: "Spotting fake airdrop sites", body: "Look at the domain age first." });
  await h.post("/api/orbit/thread", OLD, { space: "lounge", title: "Members airdrop checklist", body: "Private notes." });
  const anon = await h.page("/orbit/search?q=airdrop");
  assert.ok(anon.html.includes("Spotting fake airdrop sites"));
  assert.ok(!anon.html.includes("Members airdrop checklist"));
  const member = await h.page("/orbit/search?q=airdro", OLD);
  assert.ok(member.html.includes("Members airdrop checklist"), "prefix search, member sees lounge");
  assert.ok((await h.page("/orbit/search?q=domain")).html.includes("Spotting fake airdrop sites"));
});

test("gated spaces: free accounts can't read or post, members can, Council only for Council", async () => {
  const h = setup();
  await h.join(OLD); await h.age(OLD);
  assert.equal((await h.post("/api/orbit/thread", OLD, { space: "lounge", title: "Hello lounge people", body: "hi" })).status, 403);
  h.member(OLD.id, "scout", "Olive");
  const t = await h.post("/api/orbit/thread", OLD, { space: "lounge", title: "Hello lounge people", body: "hi" });
  assert.equal(t.ok, true);
  assert.equal((await h.page(`/orbit/t/${t.threadId}`)).status, 401);
  assert.equal((await h.page(`/orbit/t/${t.threadId}`, NEWBIE)).status, 403);
  assert.equal((await h.page(`/orbit/t/${t.threadId}`, OLD)).status, 200);
  assert.equal((await h.post("/api/orbit/thread", OLD, { space: "council", title: "Council only thread", body: "hi" })).status, 403);
  // Frag endpoint (Mini App) follows the same rules.
  const frag = await (await h.req("GET", `/api/orbit/frag?path=${encodeURIComponent(`/orbit/t/${t.threadId}`)}`, OLD)).json();
  assert.equal(frag.status, 200);
  assert.ok(frag.html.includes("Hello lounge people"));
  const fragAnon = await (await h.req("GET", `/api/orbit/frag?path=${encodeURIComponent(`/orbit/t/${t.threadId}`)}`)).json();
  assert.ok(!fragAnon.html.includes("Hello lounge people"));
});

test("three reports hold a post and send the team Approve/Remove/Mute buttons that work", async () => {
  const h = setup();
  await h.join(OLD); await h.age(OLD);
  const t = await h.post("/api/orbit/thread", OLD, { space: "research", title: "Totally normal thread title", body: "Normal body." });
  const op = h.env.DB.prepare("SELECT id FROM orbit_posts WHERE thread_id = ?").bind(t.threadId).first().id;
  for (const u of R.slice(0, 2)) assert.equal((await h.post("/api/orbit/report", u, { postId: op, reason: "Spam" })).held, false);
  assert.equal((await h.post("/api/orbit/report", R[0], { postId: op, reason: "Spam" })).message, "You already reported this post. Thanks.");
  h.reset();
  const third = await h.post("/api/orbit/report", R[2], { postId: op, reason: "Spam" });
  assert.equal(third.held, true);
  const msg = h.last("sendMessage");
  assert.equal(msg.chat_id, 1);
  const buttons = msg.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).filter(Boolean);
  assert.deepEqual(buttons, [`fo:ok:${op}`, `fo:rm:${op}`, `fo:mu:${op}`]);
  // Held: direct link 404s for everyone but the author/team, listed nowhere.
  assert.equal((await h.page(`/orbit/t/${t.threadId}`, R[0])).status, 404);
  assert.equal((await h.page(`/orbit/t/${t.threadId}`)).status, 404);
  assert.ok((await h.page(`/orbit/t/${t.threadId}`, OLD)).html.includes("Held for review"));
  assert.equal((await h.post("/api/orbit/reply", R[0], { threadId: t.threadId, body: "still here?" })).status, 404);
  assert.equal((await h.post("/api/orbit/react", R[0], { postId: op, kind: "fire" })).status, 404);
  assert.ok(!(await h.page("/orbit/s/research")).html.includes("Totally normal thread title"));
  // Non-admin can't use the buttons; admin approves.
  await h.tap({ id: 99, first_name: "X" }, `fo:ok:${op}`);
  assert.equal(h.last("answerCallbackQuery").text, "Admins only.");
  await h.tap({ id: 1, first_name: "Jazz" }, `fo:ok:${op}`);
  assert.match(h.last("answerCallbackQuery").text, /Approved/);
  assert.ok((await h.page("/orbit/s/research")).html.includes("Totally normal thread title"));
  // Mute removes the post and blocks posting for 7 days.
  await h.tap({ id: 1, first_name: "Jazz" }, `fo:mu:${op}`);
  assert.equal((await h.post("/api/orbit/reply", OLD, { threadId: t.threadId, body: "still here" })).error, "muted");
});

test("team can pin and lock; locked threads refuse replies", async () => {
  const h = setup();
  await h.join(OLD); await h.age(OLD);
  const t = await h.post("/api/orbit/thread", OLD, { space: "research", title: "A thread to lock later", body: "body" });
  assert.equal((await h.post("/api/orbit/mod", OLD, { action: "lock", threadId: t.threadId })).status, 403);
  assert.equal((await h.post("/api/orbit/mod", ADMIN, { action: "lock", threadId: t.threadId })).ok, true);
  assert.equal((await h.post("/api/orbit/mod", ADMIN, { action: "pin", threadId: t.threadId })).ok, true);
  assert.equal((await h.post("/api/orbit/reply", OLD, { threadId: t.threadId, body: "hello" })).error, "locked");
  assert.ok((await h.page("/orbit/s/research")).html.includes("📌"));
  // Team-only threads in Start Here.
  assert.equal((await h.post("/api/orbit/thread", OLD, { space: "start-here", title: "Can I post here?", body: "x?" })).error, "team_only");
  assert.equal((await h.post("/api/orbit/thread", ADMIN, { space: "start-here", title: "Welcome to The Orbit", body: "Read the rules." })).ok, true);
});

test("images: magic-byte check, size cap, ownership, signed URLs in gated spaces", async () => {
  const h = setup();
  await h.join(OLD); await h.age(OLD);
  const png = new Uint8Array(64); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal((await h.post("/api/orbit/image", OLD, new Uint8Array(64).fill(65))).status, 415);
  assert.equal((await h.post("/api/orbit/image", OLD, new Uint8Array(500 * 1024))).status, 413);
  const up = await h.post("/api/orbit/image", OLD, png);
  assert.equal(up.ok, true);
  assert.equal((await h.req("GET", `/api/orbit/img/${up.imageId}`)).status, 404, "unattached images are not served");
  assert.equal((await h.post("/api/orbit/thread", R[0], { space: "research", title: "Stealing an image id", body: "x", imageId: up.imageId })).status, 403); // new member anyway
  const t = await h.post("/api/orbit/thread", OLD, { space: "research", title: "Chart I made today", body: "See image", imageId: up.imageId });
  const img = await h.req("GET", `/api/orbit/img/${up.imageId}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  // Gated: plain URL refused, signed URL from the page works.
  h.member(OLD.id, "scout", "Olive");
  const up2 = await h.post("/api/orbit/image", OLD, png);
  const g = await h.post("/api/orbit/thread", OLD, { space: "lounge", title: "Members chart today", body: "chart", imageId: up2.imageId });
  assert.equal(g.ok, true, JSON.stringify([up2, g]));
  assert.equal((await h.req("GET", `/api/orbit/img/${up2.imageId}`)).status, 403);
  const html = (await h.page(`/orbit/t/${g.threadId}`, OLD)).html;
  const src = html.match(/src="(\/api\/orbit\/img\/\d+\?[^"]+)"/)[1].replace(/&amp;/g, "&");
  assert.equal((await h.req("GET", src)).status, 200);
  assert.ok(t.ok);
});

test("bot: /orbit and /start orbit open the forum as a Mini App", async () => {
  const h = setup();
  await h.dm({ id: 5, first_name: "Ada" }, "/orbit");
  assert.equal(h.last("sendMessage").reply_markup.inline_keyboard[0][0].web_app.url, "https://x.dev/orbit");
  await h.dm({ id: 5, first_name: "Ada" }, "/start orbit");
  assert.equal(h.last("sendMessage").reply_markup.inline_keyboard[0][0].web_app.url, "https://x.dev/orbit");
});

// ---- OIDC id_token -----------------------------------------------------------------

test("verifyIdToken checks signature, issuer, audience, expiry and nonce", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = (claims, key = privateKey) => {
    const head = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
    const body = b64(claims);
    const s = createSign("RSA-SHA256").update(`${head}.${body}`).sign(key).toString("base64url");
    return `${head}.${body}.${s}`;
  };
  globalThis.fetch = async (u) => { assert.match(String(u), /jwks\.json$/); return new Response(JSON.stringify({ keys: [jwk] })); };
  _resetJwks();
  const good = { iss: "https://oauth.telegram.org", aud: "123456", sub: "abc", id: 777, exp: nowSecs() + 600, nonce: "n1" };
  assert.equal((await verifyIdToken(sign(good), { audience: "123456", nonce: "n1" })).id, 777);
  assert.equal(await verifyIdToken(sign({ ...good, aud: "999" }), { audience: "123456", nonce: "n1" }), null);
  assert.equal(await verifyIdToken(sign({ ...good, iss: "https://evil.dev" }), { audience: "123456", nonce: "n1" }), null);
  assert.equal(await verifyIdToken(sign({ ...good, exp: nowSecs() - 3600 }), { audience: "123456", nonce: "n1" }), null);
  assert.equal(await verifyIdToken(sign(good), { audience: "123456", nonce: "other" }), null);
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  assert.equal(await verifyIdToken(sign(good, other), { audience: "123456", nonce: "n1" }), null);
  assert.equal(await verifyIdToken("not.a.jwt", { audience: "123456" }), null);
});

test("login redirect uses PKCE S256 and the callback rejects a forged state", async () => {
  const h = setup();
  h.env.TG_CLIENT_ID = "123456"; h.env.TG_CLIENT_SECRET = "sec";
  const r = await h.req("GET", "/orbit/login?next=/orbit/s/safety");
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get("location"));
  assert.equal(loc.origin + loc.pathname, "https://oauth.telegram.org/auth");
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  assert.equal(loc.searchParams.get("redirect_uri"), "https://x.dev/orbit/auth/callback");
  assert.match(r.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
  const cb = await h.req("GET", `/orbit/auth/callback?code=x&state=forged`, null, null, { cookie: r.headers.get("set-cookie").split(";")[0] });
  assert.equal(cb.headers.get("location"), "/orbit?login=expired");
});

// ---- live chat Durable Object ------------------------------------------------------

function fakeDO() {
  const sockets = [];
  const rows = [];
  const rateRows = [];
  let seq = 0;
  const sql = {
    exec(q, ...a) {
      if (q.startsWith("CREATE")) return { toArray: () => [] };
      if (q.startsWith("DELETE FROM rate")) { for (let i = rateRows.length - 1; i >= 0; i--) if (rateRows[i].at < a[0]) rateRows.splice(i, 1); return {}; }
      if (q.startsWith("SELECT COUNT")) return { one: () => ({ n: rateRows.filter((r) => r.uid === a[0]).length }) };
      if (q.startsWith("INSERT INTO rate")) { rateRows.push({ uid: a[0], at: a[1] }); return {}; }
      if (q.startsWith("SELECT")) return { toArray: () => rows.slice(-a[0]).reverse() };
      if (q.startsWith("INSERT")) { const id = ++seq; rows.push({ id, uid: a[0], name: a[1], tier: a[2], team: a[3], text: a[4], at: a[5] }); return { one: () => ({ id }) }; }
      if (q.startsWith("DELETE FROM msgs WHERE id <=")) { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].id <= a[0]) rows.splice(i, 1); return {}; }
      if (q.startsWith("DELETE")) { const i = rows.findIndex((r) => r.id === a[0]); if (i >= 0) rows.splice(i, 1); return {}; }
      throw new Error(q);
    },
  };
  const ctx = { storage: { sql }, acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets, setWebSocketAutoResponse() {} };
  globalThis.WebSocketRequestResponsePair ||= class { constructor(a, b) { this.a = a; this.b = b; } };
  return { ctx, sockets, rows, rateRows };
}
function sock() {
  let att = null;
  return { sent: [], send(d) { this.sent.push(JSON.parse(d)); }, serializeAttachment(a) { att = structuredClone(a); }, deserializeAttachment() { return att; }, close() {} };
}

test("live chat: screens scams, rate limits, keeps 200, team can delete, guests read only", async () => {
  const { ctx, sockets, rows, rateRows } = fakeDO();
  const room = new OrbitChat(ctx, {});
  const a = sock(), b = sock(), guest = sock();
  const add = (ws, me) => { ctx.acceptWebSocket(ws); ws.serializeAttachment({ me, sent: [] }); };
  add(a, { id: 5, name: "Ada", canPost: true, newMember: true, team: false });
  add(b, { id: 1, name: "Jazz", canPost: true, team: true });
  add(guest, null);
  await room.webSocketMessage(guest, JSON.stringify({ type: "say", text: "hi" }));
  assert.match(guest.sent.at(-1).message, /Sign in/);
  await room.webSocketMessage(a, JSON.stringify({ type: "say", text: "hello <b>all</b>" }));
  assert.equal(b.sent.at(-1).m.text, "hello <b>all</b>"); // stored raw; client renders as text
  await room.webSocketMessage(a, JSON.stringify({ type: "say", text: "dm me for signals" }));
  assert.match(a.sent.at(-1).message, /DM me/);
  await room.webSocketMessage(a, JSON.stringify({ type: "say", text: "see https://example.com" }));
  assert.match(a.sent.at(-1).message, /links/);
  for (let i = 0; i < 6; i++) await room.webSocketMessage(a, JSON.stringify({ type: "say", text: `m${i}` }));
  assert.match(a.sent.at(-1).message, /Slow down/);
  // Reconnecting does not reset the limit (it is per user, in storage).
  const a2 = sock(); add(a2, { id: 5, name: "Ada", canPost: true, team: false });
  await room.webSocketMessage(a2, JSON.stringify({ type: "say", text: "back again" }));
  assert.match(a2.sent.at(-1).message, /Slow down/);
  // A socket older than an hour must re-authenticate.
  const stale = sock(); add(stale, { id: 9, name: "Old", canPost: true, team: false });
  stale.serializeAttachment({ me: { id: 9, name: "Old", canPost: true, team: false }, connectedAt: Date.now() - 3700_000 });
  await room.webSocketMessage(stale, JSON.stringify({ type: "say", text: "anyone there" }));
  assert.match(stale.sent.at(-1).message, /refresh your sign-in/);
  await room.webSocketMessage(a, JSON.stringify({ type: "del", id: 1 }));
  assert.match(a.sent.at(-1).message, /Team only/);
  await room.webSocketMessage(b, JSON.stringify({ type: "del", id: 1 }));
  assert.deepEqual(guest.sent.at(-1), { type: "del", id: 1 });
  for (let i = 0; i < 230; i++) { rateRows.length = 0; await room.webSocketMessage(b, JSON.stringify({ type: "say", text: `x${i}` })); }
  assert.ok(rows.length <= 200);
  assert.equal(sockets.length, 5);
});

test("audit fixes: malformed cookie, gated counts, chat tickets, best/delete bookkeeping", async () => {
  const h = setup();
  // A malformed cookie must not 500 the page.
  const bad = await h.req("GET", "/orbit", null, null, { cookie: "ot_s=%E0%A4%A" });
  assert.equal(bad.status, 200);
  // Gated space thread counts/activity are not shown to signed-out visitors.
  h.member(OLD.id, "scout", "Olive");
  await h.join(OLD);
  await h.post("/api/orbit/thread", OLD, { space: "lounge", title: "Secret lounge thread", body: "members only" });
  const home = await h.page("/orbit");
  assert.ok(!home.html.includes("Secret lounge thread"));
  assert.ok(home.html.includes("Members only"));
  const prof = await h.page(`/orbit/u/${OLD.id}`);
  assert.ok(prof.html.includes("<strong>0</strong><span class=\"muted\">posts</span>"), "gated posts not counted for anon");

  // Chat ticket: minted over POST, bound to one space, tamper-proof.
  const tk = await h.post("/api/orbit/chat-ticket", OLD, { space: "lounge" });
  assert.equal(tk.ok, true);
  const c = { bot: "ObritTitansBot", site: "https://x.dev", admins: new Set([1]) };
  assert.equal((await viewerFromChatTicket(h.env, c, tk.ticket, "lounge")).id, OLD.id);
  assert.equal(await viewerFromChatTicket(h.env, c, tk.ticket, "council"), null);
  assert.equal(await viewerFromChatTicket(h.env, c, tk.ticket + "x", "lounge"), null);
  assert.equal((await h.post("/api/orbit/chat-ticket", NEWBIE, { space: "lounge" })).status, 403);

  // Best answer: marking your own reply then switching must not eat points.
  const h2 = setup();
  await h2.join(OLD); await h2.age(OLD); await h2.join(NEWBIE);
  const t = await h2.post("/api/orbit/thread", OLD, { space: "research", title: "A question worth answering", body: "body" });
  const own = await h2.post("/api/orbit/reply", OLD, { threadId: t.threadId, body: "my own note" });
  const other = await h2.post("/api/orbit/reply", NEWBIE, { threadId: t.threadId, body: "the real answer" });
  await h2.post("/api/orbit/best", OLD, { threadId: t.threadId, postId: own.postId });
  await h2.post("/api/orbit/best", OLD, { threadId: t.threadId, postId: other.postId });
  assert.equal(h2.env.DB.prepare("SELECT helpful FROM orbit_profiles WHERE user_id = ?").bind(OLD.id).first().helpful, 0);
  assert.equal(h2.env.DB.prepare("SELECT helpful FROM orbit_profiles WHERE user_id = ?").bind(NEWBIE.id).first().helpful, 3);
  // Deleting the best reply clears the badge, the points and the reply count.
  await h2.post("/api/orbit/delete", NEWBIE, { postId: other.postId });
  const th = h2.env.DB.prepare("SELECT replies, best_post_id FROM orbit_threads WHERE id = ?").bind(t.threadId).first();
  assert.deepEqual([th.replies, th.best_post_id], [1, null]);
  assert.equal(h2.env.DB.prepare("SELECT helpful FROM orbit_profiles WHERE user_id = ?").bind(NEWBIE.id).first().helpful, 0);
});
