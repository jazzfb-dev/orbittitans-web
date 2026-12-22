// Offline tests for the Telegram bot. Telegram is mocked and D1 runs on node:sqlite.
// Run with: npm test
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";
import { buildPost, buildQuiz, buildSpark, buildVault, DAILY_LIBRARY, LIBRARY, SLOTS } from "../src/bot/content.js";
import { config } from "../src/bot/core.js";

// Minimal D1 shim over node:sqlite.
function d1() {
  const sql = new DatabaseSync(":memory:");
  for (const f of ["0001_bot.sql", "0002_bonus_days.sql"]) sql.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  return {
    prepare(q) {
      let args = [];
      const st = sql.prepare(q);
      return {
        bind(...a) { args = a; return this; },
        first() { return st.get(...args) ?? null; },
        all() { return { results: st.all(...args) }; },
        run() { const r = st.run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      };
    },
  };
}

let calls, env, waits;
const ctx = { waitUntil: (p) => waits.push(p) };
let msgId = 100;
globalThis.fetch = async (u, init) => {
  const method = String(u).split("/").pop();
  const body = JSON.parse(init.body);
  calls.push({ method, body });
  // Telegram's HTML parser rejects stray < > &; catch that here.
  for (const k of ["text", "caption"]) {
    if (body.parse_mode === "HTML" && body[k]) {
      const stripped = body[k].replace(/<\/?(b|i|code|pre|a|blockquote)( [^>]*)?>/g, "").replace(/&(lt|gt|amp|quot);/g, "");
      assert.ok(!/[<>]/.test(stripped) && !/&/.test(stripped), `bad HTML in ${method}: ${body[k]}`);
    }
  }
  if (body.caption) assert.ok(body.caption.length <= 1024, `caption too long in ${method}`);
  const result = method === "createInvoiceLink" ? "https://t.me/$invoice"
    : method === "createChatInviteLink" ? { invite_link: "https://t.me/+abc" }
    : method.startsWith("send") ? { message_id: ++msgId, chat: { id: body.chat_id } } : true;
  return new Response(JSON.stringify({ ok: true, result }));
};

const SECRET = "s3cret-value";
const hook = async (update) => {
  const res = await worker.fetch(new Request("https://x.dev/api/telegram", {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: JSON.stringify(update),
  }), env, ctx);
  await Promise.all(waits);
  return res;
};
const user = (id, name = "Ada") => ({ id, is_bot: false, first_name: name });
const dm = (from, text) => ({ message: { message_id: 1, from, chat: { id: from.id, type: "private" }, text } });
const find = (m) => calls.filter((c) => c.method === m);

beforeEach(() => {
  calls = []; waits = [];
  env = { DB: d1(), MY_BOT_TOKEN: "t", TELEGRAM_WEBHOOK_SECRET: SECRET, ADMIN_IDS: "1", SITE_URL: "https://x.dev" };
});

test("rejects webhook calls without the secret", async () => {
  const res = await worker.fetch(new Request("https://x.dev/api/telegram", { method: "POST", body: "{}" }), env, ctx);
  assert.equal(res.status, 403);
  const setup = await worker.fetch(new Request("https://x.dev/api/telegram/setup?key=nope"), env, ctx);
  assert.equal(setup.status, 403);
});

test("/api/health reports last scheduled drops, excluding drafts", async () => {
  env.DB.prepare("INSERT INTO posts (slot, kind, title, chat, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind("2026-12-22:spark", "spark", "Spark", "@OrbitTitans_Intel", 42, 1797926400).run();
  env.DB.prepare("INSERT INTO posts (slot, kind, title, chat, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind("draft:7", "draft", "Draft", "@OrbitTitans_Intel", 43, 1797926500).run();
  const res = await worker.fetch(new Request("https://x.dev/api/health"), env, ctx);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.last_drops, [
    { slot: "2026-12-22:spark", kind: "spark", message_id: 42, at: new Date(1797926400 * 1000).toISOString() },
  ]);
});

test("/start shows the menu card and records referrals once", async () => {
  await hook(dm(user(42), "/start"));
  await hook(dm(user(7, "Bo"), `/start ref_${(42).toString(36)}`));
  await hook(dm(user(7, "Bo"), `/start ref_${(99).toString(36)}`)); // later links do not overwrite
  const photos = find("sendPhoto");
  assert.equal(photos.length, 3);
  assert.match(photos[0].body.photo, /\/assets\/tg\/start\.jpg$/);
  const row = env.DB.prepare("SELECT referred_by FROM users WHERE id = 7").first();
  assert.equal(row.referred_by, 42);
});

test("tier deep link creates a 30-day Stars subscription invoice", async () => {
  await hook(dm(user(5), "/start tier_pro"));
  const inv = find("createInvoiceLink")[0].body;
  assert.equal(inv.currency, "XTR");
  assert.equal(inv.subscription_period, 2592000);
  assert.equal(inv.prices[0].amount, 750);
  assert.ok(inv.description.length <= 255);
});

test("pre-checkout only accepts matching tier and amount", async () => {
  await hook({ pre_checkout_query: { id: "q1", from: user(5), currency: "XTR", total_amount: 750, invoice_payload: "sub:pro:5" } });
  await hook({ pre_checkout_query: { id: "q2", from: user(5), currency: "XTR", total_amount: 1, invoice_payload: "sub:pro:5" } });
  const a = find("answerPreCheckoutQuery");
  assert.equal(a[0].body.ok, true);
  assert.equal(a[1].body.ok, false);
});

test("payment activates membership, issues a join-request link, rewards the inviter, is idempotent", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  await hook(dm(user(42), "/start"));
  await hook(dm(user(7), `/start ref_${(42).toString(36)}`));
  const pay = { message: { message_id: 9, from: user(7), chat: { id: 7, type: "private" }, successful_payment: {
    currency: "XTR", total_amount: 750, invoice_payload: "sub:pro:7", telegram_payment_charge_id: "ch1",
    subscription_expiration_date: 1900000000, is_recurring: true, is_first_recurring: true } } };
  await hook(pay);
  await hook(pay); // Telegram retry
  assert.equal(find("createChatInviteLink").length, 1);
  assert.equal(find("createChatInviteLink")[0].body.creates_join_request, true);
  const u = env.DB.prepare("SELECT tier, sub_until FROM users WHERE id = 7").first();
  assert.deepEqual({ ...u }, { tier: "pro", sub_until: 1900000000 });
  assert.ok(find("sendMessage").some((c) => c.body.chat_id === 42 && /joined <b>Pro/.test(c.body.text)));
  assert.equal(env.DB.prepare("SELECT bonus_days FROM users WHERE id = 42").first().bonus_days, 7);
});

test("admin text becomes a draft; queue then cron publishes it with share buttons", async () => {
  await hook(dm(user(1), "Big news: the Academy opens Monday"));
  const draft = env.DB.prepare("SELECT * FROM drafts").first();
  assert.equal(draft.status, "draft");
  await hook({ callback_query: { id: "c1", from: user(1), data: `d:art:${draft.id}`, message: { message_id: 5, chat: { id: 1 }, photo: [{}] } } });
  assert.equal(env.DB.prepare("SELECT art FROM drafts").first().art, "monday");
  await hook({ callback_query: { id: "c2", from: user(1), data: `d:q:${draft.id}`, message: { message_id: 5, chat: { id: 1 }, photo: [{}] } } });
  calls = [];
  const tuesday = Date.UTC(2026, 11, 22, 13); // 13:00 UK feature slot
  await runHours(tuesday, 1);
  const post = find("sendPhoto")[0].body;
  assert.equal(post.chat_id, "@OrbitTitans_Intel");
  assert.equal(post.caption, "Big news: the Academy opens Monday");
  const markup = find("editMessageReplyMarkup")[0].body.reply_markup.inline_keyboard;
  assert.match(markup[0][0].url, /t\.me\/share\/url\?url=https%3A%2F%2Ft\.me%2FOrbitTitans_Intel%2F\d+/);
  assert.equal(env.DB.prepare("SELECT status FROM drafts").first().status, "posted");
  // The same slot never posts twice.
  calls = []; waits = [];
  await runHours(tuesday, 1);
  assert.equal(find("sendPhoto").length, 0);
});

test("non-admins cannot touch drafts", async () => {
  await hook({ callback_query: { id: "c1", from: user(9), data: "d:pub:1", message: { message_id: 5, chat: { id: 9 } } } });
  assert.equal(find("answerCallbackQuery")[0].body.text, "Admins only.");
});

const runHours = async (fromUtc, hours) => {
  for (let h = 0; h < hours; h++) {
    await worker.scheduled({ cron: "0 * * * *", scheduledTime: fromUtc + h * 3600000 }, env, ctx);
    await Promise.all(waits);
  }
};

test("hourly trigger follows the UK timetable for a whole week", async () => {
  const log = [];
  for (let i = 0; i < 7; i++) {
    calls = []; waits = [];
    await runHours(Date.UTC(2026, 11, 21 + i, 0), 24); // Mon 21 Dec .. Sun 27 Dec (GMT)
    const out = calls.filter((c) => ["sendPhoto", "sendMessage", "sendPoll"].includes(c.method)).map((c) =>
      c.method === "sendPhoto" ? c.body.photo.split("/").pop().replace(".jpg", "") : c.method === "sendPoll" ? (c.body.type === "quiz" ? "quiz" : "poll") : /DAILY SPARK/.test(c.body.text) ? "spark" : "vault");
    log.push(out.join(" "));
    if (i === 6) assert.equal((find("sendPhoto").find((c) => /recap/.test(c.body.photo)).body.caption.match(/▸/g) || []).length, 6);
  }
  assert.deepEqual(log, [
    "spark monday quiz goals", "spark academy quiz vault", "spark safety quiz vault", "spark research quiz vault",
    "spark pulse poll quiz wins", "spark terms quiz vault", "spark recap quiz vault",
  ]);
  const quiz = calls.find((c) => c.body.type === "quiz").body;
  assert.equal(quiz.options.length, 4);
  assert.ok(quiz.explanation.length <= 200 && quiz.question.length <= 300);
});

test("timetable shifts with British Summer Time", async () => {
  await runHours(Date.UTC(2027, 5, 14, 0), 24); // Monday 14 June 2027, BST
  assert.ok(calls.some((c) => /DAILY SPARK/.test(c.body.text || "")));
  const { slotAt } = await import("../src/bot/content.js");
  assert.equal(slotAt(new Date(Date.UTC(2027, 5, 14, 7))).slot, "spark"); // 08:00 BST
  assert.equal(slotAt(new Date(Date.UTC(2026, 11, 21, 8))).slot, "spark"); // 08:00 GMT
  assert.equal(slotAt(new Date(Date.UTC(2026, 11, 26, 10))).slot, "spark"); // Saturday 10:00
});

test("a Sunday with nothing to recap posts the channel intro instead", async () => {
  await runHours(Date.UTC(2026, 11, 20, 14), 1); // Sunday 14:00 UK feature slot
  const post = find("sendPhoto")[0].body;
  assert.match(post.photo, /start\.jpg$/);
  assert.match(post.caption, /Welcome to OrbitTitans/);
});

test("every library item renders valid captions for a whole year", () => {
  for (let w = 0; w < 52; w++) {
    const d = new Date(Date.UTC(2027, 0, 4 + w * 7));
    for (const s of Object.values(SLOTS)) {
      if (s.kind === "recap") continue;
      const p = buildPost(s.kind, d);
      assert.ok(p.caption.length <= 1024, `${s.kind} too long`);
      if (p.poll) assert.ok(p.poll.options.every((o) => o.length <= 100) && p.poll.question.length <= 300);
    }
    for (const k of ["goals", "wins"]) assert.ok(buildPost(k, d).caption.length < 1024);
  }
  assert.ok(LIBRARY.academy.length >= 8);
  for (let day = 0; day < 60; day++) {
    const d = new Date(Date.UTC(2027, 0, 1 + day));
    const q = buildQuiz(d).quiz;
    assert.equal(q.options.length, new Set(q.options).size);
    assert.ok(q.options.every((o) => o.length <= 100) && q.explanation.length <= 200);
    assert.ok(buildSpark(d).caption.length < 1024 && buildVault(d).caption.length < 1024);
  }
  for (const [question, options, correct] of DAILY_LIBRARY.QUIZ) assert.ok(options[correct], question);
});

test("Vault welcome: one card at a time, join notice removed, new-member links removed", async () => {
  const group = { id: -5, type: "supergroup", username: "OrbitVault_web" };
  await hook({ message: { message_id: 10, from: user(3), chat: group, new_chat_members: [user(3, "Cy")] } });
  await hook({ message: { message_id: 11, from: user(4), chat: group, new_chat_members: [user(4, "Di")] } });
  const dels = find("deleteMessage").map((c) => c.body.message_id);
  assert.ok(dels.includes(10) && dels.includes(11));
  assert.equal(find("sendPhoto").length, 2);
  const firstWelcome = msgId - 1; // ids are sequential in the mock
  assert.ok(dels.includes(firstWelcome), "first welcome deleted when the second arrives");
  assert.match(find("sendPhoto")[0].body.caption, /Cy/);
  calls = [];
  await hook({ message: { message_id: 12, from: user(4), chat: group, text: "join my pump t.me/scam" } });
  assert.equal(find("deleteMessage")[0]?.body.message_id, 12);
});

test("setup sets webhook with secret and opens the admin claim", async () => {
  env.ADMIN_IDS = "";
  const res = await worker.fetch(new Request(`https://x.dev/api/telegram/setup?key=${SECRET}`), env, ctx);
  assert.equal(res.status, 200);
  const wh = find("setWebhook")[0].body;
  assert.equal(wh.url, "https://x.dev/api/telegram");
  assert.equal(wh.secret_token, SECRET);
  await hook(dm(user(77), "/claim"));
  await hook(dm(user(78), "/claim"));
  assert.equal(config(env).admins.size, 0);
  assert.equal(env.DB.prepare("SELECT v FROM kv WHERE k = 'admins'").first().v, "77");
});

test("expired members are removed and told kindly", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, created_at) VALUES (8, 'Ed', 'scout', 1, 1)").run();
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  assert.equal(find("banChatMember")[0].body.user_id, 8);
  assert.equal(find("unbanChatMember")[0].body.only_if_banned, true);
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 8").first().tier, null);
});

test("/launch sets descriptions, posts and pins both welcomes once", async () => {
  await hook(dm(user(1), "/launch"));
  const desc = find("setChatDescription");
  assert.equal(desc.length, 2);
  assert.ok(desc.every((d) => d.body.description.length <= 255));
  assert.deepEqual(find("sendPhoto").map((p) => p.body.chat_id), ["@OrbitTitans_Intel", "@OrbitVault_web"]);
  assert.equal(find("pinChatMessage").length, 2);
  assert.match(find("sendMessage").at(-1).body.text, /✅ Vault welcome pinned/);
  calls = [];
  await hook(dm(user(1), "/launch"));
  assert.equal(find("sendPhoto").length, 0);
  await hook(dm(user(9), "/launch")); // non-admins get nothing
  assert.equal(find("setChatDescription").length, 0);
  // After launch, an empty Sunday posts a lesson instead of a second intro.
  calls = []; waits = [];
  await runHours(Date.UTC(2026, 11, 20, 14), 1);
  assert.match(find("sendPhoto")[0].body.photo, /academy\.jpg$/);
});

test("/setmembers links a private group, then payments invite there and /refund undoes it", async () => {
  const priv = { id: -1009, type: "supergroup", title: "Members" };
  // Public groups are refused.
  await hook({ message: { message_id: 1, from: user(1), chat: { ...priv, username: "open" }, text: "/setmembers" } });
  assert.match(find("sendMessage").at(-1).body.text, /public link/);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    const method = String(u).split("/").pop();
    if (method === "getMe") return new Response(JSON.stringify({ ok: true, result: { id: 555 } }));
    if (method === "getChatMember") return new Response(JSON.stringify({ ok: true, result: { status: "administrator", can_invite_users: true, can_restrict_members: true } }));
    return realFetch(u, init);
  };
  await hook({ message: { message_id: 2, from: user(9), chat: priv, text: "/setmembers" } }); // non-admin ignored
  assert.equal(env.DB.prepare("SELECT v FROM kv WHERE k = 'members_chat'").first(), null);
  await hook({ message: { message_id: 3, from: user(1), chat: priv, text: "/setmembers" } });
  globalThis.fetch = realFetch;
  assert.equal(env.DB.prepare("SELECT v FROM kv WHERE k = 'members_chat'").first().v, "-1009");
  calls = [];
  await hook({ message: { message_id: 9, from: user(7), chat: { id: 7, type: "private" }, successful_payment: {
    currency: "XTR", total_amount: 250, invoice_payload: "sub:scout:7", telegram_payment_charge_id: "ch9",
    subscription_expiration_date: 1900000000, is_recurring: true, is_first_recurring: true } } });
  assert.equal(find("createChatInviteLink")[0].body.chat_id, "-1009");
  calls = [];
  await hook(dm(user(1), "/refund 7"));
  assert.equal(find("editUserStarSubscription")[0].body.is_canceled, true);
  assert.equal(find("refundStarPayment")[0].body.telegram_payment_charge_id, "ch9");
  assert.equal(find("banChatMember")[0].body.chat_id, "-1009");
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 7").first().tier, null);
});

const pay = (uid, tier, amount, charge, extra = {}) => ({ message: { message_id: 9, from: user(uid), chat: { id: uid, type: "private" }, successful_payment: {
  currency: "XTR", total_amount: amount, invoice_payload: `sub:${tier}:${uid}`, telegram_payment_charge_id: charge,
  subscription_expiration_date: Math.floor(Date.now() / 1000) + 2592000, is_recurring: true, is_first_recurring: true, ...extra } } });

test("join requests: members approved, strangers declined and pointed to memberships", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  await hook(pay(7, "scout", 250, "a1"));
  calls = [];
  await hook({ chat_join_request: { chat: { id: -100123 }, from: user(7), user_chat_id: 7, date: 1 } });
  await hook({ chat_join_request: { chat: { id: -100123 }, from: user(8), user_chat_id: 8, date: 1 } });
  assert.equal(find("approveChatJoinRequest")[0].body.user_id, 7);
  assert.equal(find("declineChatJoinRequest")[0].body.user_id, 8);
  // Someone added by hand without a membership is removed.
  calls = [];
  await hook({ message: { message_id: 20, from: user(3), chat: { id: -100123, type: "supergroup" }, new_chat_members: [user(8), user(7)] } });
  assert.deepEqual(find("banChatMember").map((c) => c.body.user_id), [8]);
});

test("upgrading cancels the lower subscription; buying a lower tier is blocked", async () => {
  await hook(pay(7, "pro", 750, "p1"));
  calls = [];
  await hook(pay(7, "council", 2500, "c1"));
  assert.equal(find("editUserStarSubscription")[0].body.telegram_payment_charge_id, "p1");
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 7").first().tier, "council");
  // A late Pro renewal never downgrades.
  await hook(pay(7, "pro", 750, "p2", { is_first_recurring: false }));
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 7").first().tier, "council");
  calls = [];
  await hook(dm(user(7), "/start tier_pro"));
  assert.equal(find("createInvoiceLink").length, 0);
  assert.match(find("sendPhoto")[0].body.caption, /already a <b>Council<\/b>/);
});

test("payment failures return 500 so Telegram retries, and nothing is half-recorded", async () => {
  const good = env.DB;
  env.DB = { prepare: (q) => (/UPDATE users SET tier/.test(q) ? { bind: () => ({ run: () => { throw new Error("D1 down"); } }) } : good.prepare(q)) };
  const req = () => new Request("https://x.dev/api/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: JSON.stringify(pay(7, "scout", 250, "z1")) });
  const res = await worker.fetch(req(), env, ctx);
  assert.equal(res.status, 500);
  assert.equal(good.prepare("SELECT COUNT(*) AS n FROM payments").first().n, 0);
  env.DB = good;
  assert.equal((await worker.fetch(req(), env, ctx)).status, 200);
  assert.equal(good.prepare("SELECT tier FROM users WHERE id = 7").first().tier, "scout");
});

test("/paysupport and /terms answer, as Telegram's Stars rules require", async () => {
  await hook(dm(user(5), "/paysupport"));
  await hook(dm(user(5), "/terms"));
  const [a, b] = find("sendMessage");
  assert.match(a.body.text, /Payment support/);
  assert.match(b.reply_markup?.inline_keyboard?.[0]?.[0]?.url || b.body.reply_markup.inline_keyboard[0][0].url, /terms\.html$/);
  calls = [];
  await hook(dm(user(5), "/paysupport I paid twice"));
  assert.ok(find("sendMessage").some((c) => c.body.chat_id === 1 && /\[Payment\] I paid twice/.test(c.body.text)));
});

test("expiry keeps members queued when removal fails, and bonus days extend access", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, bonus_days, created_at) VALUES (8, 'Ed', 'scout', ?, 0, 1)").bind(Math.floor(Date.now() / 1000) - 3 * 86400).run();
  env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, bonus_days, created_at) VALUES (9, 'Fi', 'scout', ?, 7, 1)").bind(Math.floor(Date.now() / 1000) - 3 * 86400).run();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => (String(u).endsWith("/banChatMember") ? new Response(JSON.stringify({ ok: false, description: "not enough rights" })) : realFetch(u, init));
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  globalThis.fetch = realFetch;
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 8").first().tier, "scout"); // retried next run
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 9").first().tier, "scout"); // bonus days still running
  calls = []; waits = [];
  await runHours(Date.UTC(2026, 11, 23, 13), 1);
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 8").first().tier, null);
});

test("expiry: unknown getChatMember failure keeps member queued and alerts admins, then retries", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  const past = Math.floor(Date.now() / 1000) - 10 * 86400;
  env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, bonus_days, created_at) VALUES (8, 'Ed', 'scout', ?, 7, 1)").bind(past).run();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => (String(u).endsWith("/getChatMember")
    ? new Response(JSON.stringify({ ok: false, error_code: 403, description: "Forbidden: bot is not a member of the supergroup chat" }))
    : realFetch(u, init));
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  globalThis.fetch = realFetch;
  const row = env.DB.prepare("SELECT tier, bonus_days FROM users WHERE id = 8").first();
  assert.equal(row.tier, "scout"); // not silently cleared while removal is unconfirmed
  assert.equal(row.bonus_days, 7); // not consumed until removal actually happens
  assert.equal(find("banChatMember").length, 0);
  assert.ok(find("sendMessage").some((c) => c.body.chat_id === 1 && /Could not remove expired member/.test(c.body.text)));
  calls = []; waits = [];
  await runHours(Date.UTC(2026, 11, 23, 13), 1); // next sweep retries and succeeds
  assert.equal(find("banChatMember")[0].body.user_id, 8);
  const after = env.DB.prepare("SELECT tier, bonus_days FROM users WHERE id = 8").first();
  assert.equal(after.tier, null);
  assert.equal(after.bonus_days, 0);
});

test("expiry: user not found counts as confirmed removal", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, bonus_days, created_at) VALUES (8, 'Ed', 'scout', 1, 0, 1)").run();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => (String(u).endsWith("/getChatMember")
    ? new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: user not found" }))
    : realFetch(u, init));
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  globalThis.fetch = realFetch;
  assert.equal(env.DB.prepare("SELECT tier FROM users WHERE id = 8").first().tier, null);
  assert.equal(find("banChatMember").length, 0);
  assert.ok(!find("sendMessage").some((c) => /Could not remove/.test(c.body.text || "")));
});

test("referral bonus extends one membership once, then is gone on rejoin", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  await hook(dm(user(42), "/start"));
  env.DB.prepare("UPDATE users SET bonus_days = 7 WHERE id = 42").run(); // earned, unused
  await hook(pay(42, "scout", 250, "b1"));
  let row = env.DB.prepare("SELECT tier, sub_until, bonus_days FROM users WHERE id = 42").first();
  assert.equal(row.tier, "scout");
  assert.equal(row.bonus_days, 7); // applying to this membership
  assert.ok(row.sub_until + row.bonus_days * 86400 > row.sub_until);
  // Membership plus bonus runs out; the sweep consumes the bonus.
  env.DB.prepare("UPDATE users SET sub_until = ? WHERE id = 42").bind(Math.floor(Date.now() / 1000) - 10 * 86400).run();
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  row = env.DB.prepare("SELECT tier, bonus_days FROM users WHERE id = 42").first();
  assert.equal(row.tier, null);
  assert.equal(row.bonus_days, 0);
  // Rejoining does not get the same bonus days again.
  await hook(pay(42, "scout", 250, "b2"));
  row = env.DB.prepare("SELECT tier, sub_until, bonus_days FROM users WHERE id = 42").first();
  assert.equal(row.tier, "scout");
  assert.equal(row.bonus_days, 0);
  assert.ok(row.sub_until > Math.floor(Date.now() / 1000));
});

test("refund consumes bonus days and keeps removal retryable on unknown failure", async () => {
  env.MEMBERS_CHAT_ID = "-100123";
  await hook(pay(7, "scout", 250, "r1"));
  env.DB.prepare("UPDATE users SET bonus_days = 7 WHERE id = 7").run();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => (String(u).endsWith("/getChatMember")
    ? new Response(JSON.stringify({ ok: false, error_code: 403, description: "Forbidden: bot is not a member of the supergroup chat" }))
    : realFetch(u, init));
  await hook(dm(user(1), "/refund 7"));
  globalThis.fetch = realFetch;
  let row = env.DB.prepare("SELECT tier, sub_until, bonus_days FROM users WHERE id = 7").first();
  assert.equal(row.tier, "scout"); // kept so the expiry sweep retries removal
  assert.equal(row.sub_until, 0);
  assert.equal(row.bonus_days, 0); // consumed by the refund
  await runHours(Date.UTC(2026, 11, 22, 13), 1);
  row = env.DB.prepare("SELECT tier FROM users WHERE id = 7").first();
  assert.equal(row.tier, null);
});
