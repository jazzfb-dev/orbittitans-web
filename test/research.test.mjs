import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";
import { FRAMEWORKS, framework } from "../src/bot/premium/research.js";

const ADMIN = user(1, "Boss");
const MON_9 = Date.UTC(2026, 11, 21, 9); // Monday 09:00 UK (GMT in winter)
const addNote = (h, title, body = "Body text", at = 1766000000) =>
  h.env.DB.prepare("INSERT INTO research_notes (kind, title, body, tier, created_at) VALUES ('note', ?, ?, 'pro', ?)").bind(title, body, at).run();
const toGroup = (h, method) => h.find(method).filter((x) => x.body.chat_id === "-100123");
const buttons = (body) => body.reply_markup.inline_keyboard.flat();

test("/note saves, posts a photo to the members group and pings Pro+ members", async () => {
  const h = harness();
  h.env.MEMBERS_CHAT_ID = "-100123";
  h.member(7, "pro");
  h.member(8, "scout");
  h.member(9, "council");
  await h.dm(ADMIN, "/note BTC <halving> & supply\nLine one.\nLine two.");
  const [post] = toGroup(h, "sendPhoto");
  assert.equal(post.body.photo, "https://x.dev/assets/tg/research.jpg");
  assert.match(post.body.caption, /^◆ <b>RESEARCH DESK<\/b>\n\n<b>BTC &lt;halving&gt; &amp; supply<\/b>\n\nLine one\.\nLine two\./);
  assert.match(post.body.caption, /Not financial advice\.<\/i>$/);
  const dms = h.find("sendMessage").filter((x) => x.body.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data === "rs:n:1");
  assert.deepEqual(dms.map((x) => x.body.chat_id).sort(), [7, 9]);
  const report = h.last("sendMessage");
  assert.equal(report.chat_id, 1);
  assert.match(report.text, /✅/);
  assert.match(report.text, /members group: yes/);
  assert.match(report.text, /notified: 2/);
  const row = h.env.DB.raw.prepare("SELECT * FROM research_notes WHERE id = 1").get();
  assert.equal(row.kind, "note");
  assert.equal(row.tier, "pro");
  assert.ok(row.posted_message_id > 0);
});

test("a long /note posts only a short Pro teaser to the group, and the deep link opens the full note", async () => {
  const h = harness();
  h.env.MEMBERS_CHAT_ID = "-100123";
  const long = "Supply & demand <analysis>. ".repeat(250);
  await h.dm(ADMIN, `/note Deep dive\n${long}`);
  const [post] = toGroup(h, "sendPhoto");
  assert.ok(post.body.caption.length < 700);
  assert.match(post.body.caption, /…\n\n🔒 The full note is for Pro members and above\.\n\n<i>Education only\. Not financial advice\.<\/i>$/);
  assert.equal(buttons(post.body)[0].url, "https://t.me/ObritTitansBot?start=note_1");
  h.reset();
  h.member(7, "pro");
  await h.dm(user(7), "/start note_1");
  const full = h.last("sendMessage");
  assert.ok(full.text.length > 3000 && full.text.length <= 4096);
  h.reset();
  h.member(8, "scout");
  await h.dm(user(8), "/start note_1");
  assert.doesNotMatch(JSON.stringify(h.find("sendMessage").concat(h.find("sendPhoto"))), /Supply &amp; demand/);
});

test("/note without a members group still saves and notifies, and says so", async () => {
  const h = harness();
  h.member(7, "pro");
  await h.dm(ADMIN, "/note Title\nBody");
  assert.equal(h.find("sendPhoto").length, 0);
  assert.match(h.last("sendMessage").text, /no members group linked/);
  assert.match(h.last("sendMessage").text, /notified: 1/);
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM research_notes").get().n, 1);
});

test("/note needs a body, and is admin only", async () => {
  const h = harness();
  await h.dm(ADMIN, "/note Only a title");
  assert.match(h.last("sendMessage").text, /Use:/);
  h.member(7, "pro");
  await h.dm(user(7), "/note Sneaky\nBody");
  assert.match(h.last("sendMessage").text, /did not catch that/);
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM research_notes").get().n, 0);
});

test("/research archive pages newest first and opens full notes; Scouts get the upsell", async () => {
  const h = harness();
  for (let i = 1; i <= 7; i++) addNote(h, `Note ${i}`, `Body ${i}`, 1766000000 + i);
  addNote(h, "Huge", "x & y ".repeat(1500));
  h.member(7, "pro");
  h.member(8, "scout");

  await h.dm(user(8), "/research");
  assert.match(h.last("sendMessage").text, /🔒/);

  await h.dm(user(7), "/research");
  let view = h.last("sendMessage");
  assert.match(view.text, /RESEARCH DESK/);
  let ids = buttons(view).map((b) => b.callback_data);
  assert.deepEqual(ids.slice(0, 5), ["rs:n:8", "rs:n:7", "rs:n:6", "rs:n:5", "rs:n:4"]);
  assert.ok(ids.includes("rs:p:1") && ids.includes("hub") && !ids.includes("rs:p:-1"));

  await h.tap(user(7), "rs:p:1");
  view = h.last("editMessageText");
  ids = buttons(view).map((b) => b.callback_data);
  assert.deepEqual(ids.filter((d) => d.startsWith("rs:n:")), ["rs:n:3", "rs:n:2", "rs:n:1"]);
  assert.ok(ids.includes("rs:p:0"));

  await h.tap(user(7), "rs:n:2");
  view = h.last("editMessageText");
  assert.match(view.text, /<b>Note 2<\/b>\n\nBody 2/);
  assert.match(view.text, /Not financial advice/);
  assert.equal(buttons(view)[0].text, "‹ Archive");

  await h.tap(user(7), "rs:n:8"); // long note is trimmed (harness checks the 4096 limit)
  assert.match(h.last("editMessageText").text, /…/);

  // Long note opened from a photo message (e.g. the hub) arrives as a new message.
  h.reset();
  await h.tap(user(7), "rs:n:8", { message_id: 5, chat: { id: 7 }, photo: [{}], caption: "x" });
  assert.equal(h.find("editMessageCaption").length, 0);
  assert.match(h.last("sendMessage").text, /<b>Huge<\/b>/);

  h.reset();
  await h.tap(user(8), "rs:n:2");
  assert.equal(h.find("editMessageText").length, 0);
  assert.match(h.last("sendMessage").text, /🔒/);
});

test("hub button opens the desk, empty state is friendly", async () => {
  const h = harness();
  h.member(7, "pro");
  await h.dm(user(7), "/hub");
  assert.ok(buttons(h.last("sendMessage")).some((b) => b.callback_data === "rs:home" && b.text === "📊 Research desk"));
  await h.tap(user(7), "rs:home");
  assert.match(h.last("editMessageText").text, /No desk notes yet/);
});

test("Monday 09:00 posts the queued /brief once, then an evergreen framework next week", async () => {
  const h = harness();
  h.env.MEMBERS_CHAT_ID = "-100123";
  h.member(8, "scout");
  await h.dm(ADMIN, "/brief First draft");
  await h.dm(ADMIN, "/brief Big week: <CPI> Wednesday & FOMC.\nStay small.");
  assert.match(h.last("sendMessage").text, /replaces/);
  h.reset();

  await h.runHours(MON_9 - 3600000, 3); // 08:00, 09:00, 10:00
  const posts = toGroup(h, "sendPhoto").filter((x) => x.body.photo.endsWith("/monday.jpg"));
  assert.equal(posts.length, 1);
  assert.match(posts[0].body.caption, /^◆ <b>WEEKLY MEMBERS BRIEFING<\/b>\n\nBig week: &lt;CPI&gt; Wednesday &amp; FOMC\.\nStay small\./);
  assert.ok(!/First draft/.test(posts[0].body.caption));
  const ping = h.find("sendMessage").find((x) => x.body.chat_id === 8);
  assert.match(ping.body.text, /members briefing/);
  assert.equal(buttons(ping.body)[0].url, `https://t.me/c/123/${h.env.DB.raw.prepare("SELECT message_id FROM posts WHERE slot = '2026-12-21:members-brief'").get().message_id}`);
  assert.ok(h.env.DB.raw.prepare("SELECT posted_at FROM research_notes WHERE kind = 'brief'").get().posted_at);

  h.reset();
  await h.runHours(MON_9, 1); // same hour again: idempotent
  assert.equal(toGroup(h, "sendPhoto").filter((x) => x.body.photo.endsWith("/monday.jpg")).length, 0);

  await h.runHours(MON_9 + 7 * 86400000, 1);
  const [next] = toGroup(h, "sendPhoto").filter((x) => x.body.photo.endsWith("/monday.jpg"));
  assert.match(next.body.caption, new RegExp(`framework: ${framework("2026-12-28").title}`));
  assert.match(next.body.caption, /Not financial advice/);
});

test("no members group means no Monday briefing, and frameworks rotate weekly", async () => {
  const h = harness();
  await h.runHours(MON_9, 1);
  assert.equal(h.find("sendPhoto").filter((x) => x.body.photo.endsWith("/monday.jpg")).length, 0);
  assert.equal(FRAMEWORKS.length, 8);
  assert.notEqual(framework("2026-12-21").title, framework("2026-12-28").title);
});
