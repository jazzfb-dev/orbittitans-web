import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";
import { parseEvent, ukToUtc, ukWhen } from "../src/bot/premium/events.js";

// A fixed clock: Tue 1 Jun 2027, 12:00 UTC (13:00 BST).
const NOW = Date.UTC(2027, 5, 1, 12, 0);
const realNow = Date.now;
const at = (ms) => { Date.now = () => ms; };
afterEach(() => { Date.now = realNow; });

const admin = user(1, "Boss");

function setup() {
  at(NOW);
  const h = harness();
  h.env.MEMBERS_CHAT_ID = "-100123";
  return h;
}
const dmsTo = (h, id) => h.find("sendMessage").filter((c) => Number(c.body.chat_id) === id).map((c) => c.body);
const event = (h, id) => h.env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();

test("UK time converts to UTC with BST and GMT", () => {
  assert.equal(ukToUtc(2027, 7, 15, 18, 0), Date.UTC(2027, 6, 15, 17, 0)); // BST
  assert.equal(ukToUtc(2027, 1, 15, 18, 0), Date.UTC(2027, 0, 15, 18, 0)); // GMT
  assert.equal(ukToUtc(2027, 3, 28, 0, 30), Date.UTC(2027, 2, 28, 0, 30)); // just before the clocks change
  assert.equal(ukToUtc(2027, 3, 28, 3, 0), Date.UTC(2027, 2, 28, 2, 0)); // just after
  assert.equal(ukWhen(Date.UTC(2027, 6, 15, 17, 0) / 1000), "Thu 15 Jul, 18:00 UK");
});

test("parseEvent validates input", () => {
  const s = NOW / 1000;
  assert.match(parseEvent("", s).error, /could not read/);
  assert.match(parseEvent("party 2027-07-01 18:00 Hi", s).error, /ama, strategy or roundtable/);
  assert.match(parseEvent("ama 2027-02-30 18:00 Hi", s).error, /date does not exist/);
  assert.match(parseEvent("ama 2027-07-01 25:00 Hi", s).error, /time does not exist/);
  assert.match(parseEvent("ama 2027-05-01 18:00 Hi", s).error, /already passed/);
  assert.match(parseEvent("ama 2027-07-01 18:00 | https://x.y", s).error, /title/);
  assert.match(parseEvent("ama 2027-07-01 18:00 Hi | javascript:alert(1)", s).error, /https/);
  const ok = parseEvent("Strategy 2027-07-01 18:00 Q3 plan | https://meet.example/x", s);
  assert.deepEqual(ok, { kind: "strategy", startsAt: Date.UTC(2027, 6, 1, 17, 0) / 1000, title: "Q3 plan", link: "https://meet.example/x", tier: "pro" });
});

test("/event is admin only and replies with usage on bad input", async () => {
  const h = setup();
  await h.dm(user(7), "/event ama 2027-07-01 18:00 Hi");
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) AS n FROM events").first().n, 0);
  await h.dm(admin, "/event ama tomorrow Hi");
  assert.match(h.last("sendMessage").text, /Usage/);
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) AS n FROM events").first().n, 0);
});

test("creating an AMA announces in the group and DMs eligible members", async () => {
  const h = setup();
  h.member(10, "scout"); h.member(11, "pro"); h.member(12, "council");
  h.env.DB.prepare("INSERT INTO users (id, first_name, tier, sub_until, created_at) VALUES (13, 'Old', 'pro', 5, 1)").run(); // lapsed
  await h.dm(admin, "/event ama 2027-07-01 18:00 Ask <us> anything | https://t.me/+live");
  const ev = event(h, 1);
  assert.equal(ev.tier, "scout");
  assert.equal(ev.starts_at, Date.UTC(2027, 6, 1, 17, 0) / 1000);
  const photo = h.last("sendPhoto");
  assert.equal(photo.chat_id, "-100123");
  assert.match(photo.photo, /live\.jpg$/);
  assert.match(photo.caption, /Ask &lt;us&gt; anything/);
  assert.equal(photo.reply_markup.inline_keyboard[0][0].callback_data, "ev:r:1");
  for (const id of [10, 11, 12]) {
    const dm = dmsTo(h, id)[0];
    assert.ok(dm, `dm to ${id}`);
    assert.deepEqual(dm.reply_markup.inline_keyboard[0].map((b) => b.callback_data), ["ev:r:1", "ev:q:1"]);
  }
  assert.equal(dmsTo(h, 13).length, 0);
  const report = dmsTo(h, 1).at(-1).text;
  assert.match(report, /✅ <b>Event #1 created<\/b>/);
  assert.match(report, /DMs: 3 of 3/);
  assert.match(report, /members group/);
});

test("strategy sessions go to Pro and up; roundtables go to the Council chat when linked", async () => {
  const h = setup();
  h.member(10, "scout"); h.member(11, "pro"); h.member(12, "council");
  await h.dm(admin, "/event strategy 2027-07-01 18:00 Monthly plan");
  assert.equal(dmsTo(h, 10).length, 0);
  assert.equal(dmsTo(h, 11).length, 1);
  h.reset();
  h.env.COUNCIL_CHAT_ID = "-100999";
  await h.dm(admin, "/event roundtable 2027-07-02 18:00 Founders Q3");
  assert.equal(h.last("sendPhoto").chat_id, "-100999");
  assert.equal(dmsTo(h, 11).length, 0);
  assert.equal(dmsTo(h, 12).length, 1);
  assert.match(dmsTo(h, 1).at(-1).text, /Council chat/);
});

test("RSVP toggles with a count, from DM and from the group", async () => {
  const h = setup();
  h.member(10, "scout"); h.member(11, "scout");
  await h.dm(admin, "/event ama 2027-07-01 18:00 AMA");
  h.reset();
  await h.tap(user(10), "ev:r:1");
  assert.match(h.last("answerCallbackQuery").text, /You're in! ✅ 1 going/);
  assert.match(h.last("editMessageText").text, /You are going/);
  await h.tap(user(11), "ev:r:1", { message_id: 9, chat: { id: -100123, type: "supergroup" }, photo: [{}], caption: "x" });
  assert.match(h.last("answerCallbackQuery").text, /2 going/);
  assert.equal(h.find("editMessageCaption").length, 0); // group post is left alone
  await h.tap(user(10), "ev:r:1");
  assert.match(h.last("answerCallbackQuery").text, /RSVP removed\. 1 going/);
  // Non-members in the group get an alert, not a seat.
  await h.tap(user(50), "ev:r:1", { message_id: 9, chat: { id: -100123, type: "supergroup" }, photo: [{}], caption: "x" });
  assert.equal(h.last("answerCallbackQuery").show_alert, true);
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) AS n FROM event_rsvps").first().n, 1);
});

test("questions: prompt, /ask with tier and length checks, /questions lists them escaped", async () => {
  const h = setup();
  h.member(10, "scout", "Ann<i>"); h.member(11, "pro", "Bo");
  await h.dm(admin, "/event strategy 2027-07-01 18:00 Plan");
  h.reset();
  await h.tap(user(11), "ev:q:1");
  assert.match(h.last("sendMessage").text, /\/ask 1/);
  await h.dm(user(10, "Ann<i>"), "/ask 1 Can scouts ask?");
  assert.match(h.last("sendMessage").text, /Pro and above/);
  await h.dm(user(11, "Bo"), `/ask 1 ${"x".repeat(501)}`);
  assert.match(h.last("sendMessage").text, /under 500/);
  await h.dm(user(11, "Bo"), "/ask 1 Is <b>BTC</b> & ETH fine?");
  assert.match(h.last("sendMessage").text, /Question saved/);
  await h.dm(user(11, "Bo"), "/ask 99 Hello");
  assert.match(h.last("sendMessage").text, /not open/);
  await h.dm(admin, "/event ama 2027-07-02 18:00 AMA");
  await h.dm(user(10, "Ann<i>"), "/ask 2 First!");
  await h.dm(admin, "/questions 1");
  assert.match(h.last("sendMessage").text, /1\. <b>Bo<\/b>: Is &lt;b&gt;BTC&lt;\/b&gt; &amp; ETH fine\?/);
  await h.dm(admin, "/questions 2");
  assert.match(h.last("sendMessage").text, /1\. <b>Ann&lt;i&gt;<\/b>: First!/);
  await h.dm(admin, "/questions");
  assert.match(h.last("sendMessage").text, /Usage/);
});

test("/events and ev:home list upcoming events in UK time with locks, details gate the join link", async () => {
  const h = setup();
  h.member(10, "scout");
  await h.dm(admin, "/event ama 2027-07-01 18:00 Open AMA | https://t.me/+live");
  await h.dm(admin, "/event roundtable 2027-07-03 19:30 Founders");
  h.reset();
  await h.dm(user(10), "/events");
  const list = h.last("sendMessage");
  assert.match(list.text, /Thu 1 Jul, 18:00 UK/);
  assert.match(list.text, /🔒 ♛ Founder roundtable/);
  const btns = list.reply_markup.inline_keyboard.flat();
  assert.ok(btns.some((b) => b.callback_data === "ev:e:2" && b.text.startsWith("🔒")));
  assert.ok(btns.some((b) => b.callback_data === "hub"));
  // Non-members are upsold from the hub button.
  await h.tap(user(50), "ev:home");
  assert.match(h.last("sendMessage").text, /Scout and above/);
  // Details: no join link a day out.
  await h.tap(user(10), "ev:e:1");
  let d = h.last("editMessageText");
  assert.match(d.text, /appears here an hour before/);
  assert.ok(!d.reply_markup.inline_keyboard.flat().some((b) => b.url));
  assert.ok(d.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === "ev:home"));
  // Locked details offer the upgrade.
  await h.tap(user(10), "ev:e:2");
  d = h.last("editMessageText");
  assert.ok(d.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === "t:council"));
  // 30 minutes before: the join link shows.
  at(Date.UTC(2027, 6, 1, 16, 30));
  h.member(10, "scout"); // renewed, still active on the day
  await h.tap(user(10), "ev:e:1");
  d = h.last("editMessageText");
  assert.ok(d.reply_markup.inline_keyboard.flat().some((b) => b.url === "https://t.me/+live"));
});

test("hourly reminders fire once at 24h and once in the hour before the start", async () => {
  const h = setup();
  h.member(10, "scout"); h.member(11, "scout");
  await h.dm(admin, "/event ama 2027-07-01 18:00 AMA | https://t.me/+live");
  await h.tap(user(10), "ev:r:1");
  h.reset();
  const start = Date.UTC(2027, 6, 1, 17, 0);
  at(start - 3 * 86400000);
  h.member(10, "scout"); // renewed, still active on the day
  await h.runHours(start - 26 * 3600000, 28);
  await h.runHours(start - 26 * 3600000, 28); // a second pass never double-sends
  const mine = dmsTo(h, 10);
  const day = mine.filter((b) => /TOMORROW/.test(b.text));
  const soon = mine.filter((b) => /STARTING SOON/.test(b.text));
  assert.equal(day.length, 1);
  assert.equal(soon.length, 1);
  assert.match(soon[0].text, /18:00 UK, in about 60 minutes/);
  assert.equal(soon[0].reply_markup.inline_keyboard[0][0].url, "https://t.me/+live");
  assert.equal(dmsTo(h, 11).filter((b) => /TOMORROW|STARTING/.test(b.text)).length, 0);
  const ev = event(h, 1);
  assert.equal(ev.remind_24_sent, 1);
  assert.equal(ev.remind_start_sent, 1);
});

test("/cancelevent marks cancelled, tells RSVPs and closes the event", async () => {
  const h = setup();
  h.member(10, "scout");
  await h.dm(admin, "/event ama 2027-07-01 18:00 AMA");
  await h.tap(user(10), "ev:r:1");
  h.reset();
  await h.dm(admin, "/cancelevent 1");
  assert.equal(event(h, 1).status, "cancelled");
  assert.match(dmsTo(h, 10)[0].text, /EVENT CANCELLED/);
  assert.match(dmsTo(h, 1).at(-1).text, /Told 1 of 1/);
  await h.dm(admin, "/cancelevent 1");
  assert.match(h.last("sendMessage").text, /already cancelled/);
  await h.tap(user(10), "ev:r:1");
  assert.match(h.last("answerCallbackQuery").text, /no longer open/);
  await h.runHours(Date.UTC(2027, 6, 1, 16, 0), 2);
  assert.equal(dmsTo(h, 10).filter((b) => /STARTING/.test(b.text)).length, 0);
});
