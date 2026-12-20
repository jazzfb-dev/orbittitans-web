import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";

const ADMIN = user(1, "Boss");
const buttons = (body) => (body?.reply_markup?.inline_keyboard || []).flat();
const sentTo = (h, id) => h.find("sendMessage").filter((c) => c.body.chat_id === id).map((c) => c.body);

test("council desk is locked below Council, for commands and callbacks", async () => {
  const h = harness();
  await h.member(7, "pro");
  await h.dm(user(7), "/request What is the outlook for restaking?");
  assert.match(h.last("sendMessage").text, /Council and above/);
  h.reset();
  await h.tap(user(7), "cd:home");
  assert.match(h.last("sendMessage").text, /Council and above/);
  assert.equal(h.find("editMessageText").length, 0);
  await h.tap(user(7), "cd:v:1");
  assert.equal(h.find("editMessageText").length, 0);
  const n = h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM council_requests").get().n;
  assert.equal(n, 0);
});

test("requests: submit, admin notify, status buttons, answer, limits", async () => {
  const h = harness();
  await h.member(9, "council", "Eve <x>");
  const eve = user(9, "Eve <x>");

  await h.dm(eve, "/request");
  assert.match(h.last("sendMessage").text, /Write \/request/);
  await h.dm(eve, "/request short");
  assert.match(h.last("sendMessage").text, /10 characters/);
  await h.dm(eve, `/request ${"a".repeat(1001)}`);
  assert.match(h.last("sendMessage").text, /1,000/);

  h.reset();
  await h.dm(eve, "/request Tokenomics <L2> & unlocks:\nhow risky?");
  assert.equal(sentTo(h, 9)[0].text, "✅ Request #1 received. The desk aims to reply within 72 hours.");
  const note = sentTo(h, 1)[0];
  assert.match(note.text, /COUNCIL REQUEST #1/);
  assert.match(note.text, /Eve &lt;x&gt;/);
  assert.match(note.text, /&lt;L2&gt; &amp; unlocks:\nhow risky\?/);
  assert.deepEqual(buttons(note).map((b) => b.callback_data), ["cd:s:1:p", "cd:s:1:d", "cd:s:1:x"]);

  // Non-admin cannot press status buttons.
  h.reset();
  await h.tap(eve, "cd:s:1:p");
  assert.equal(h.last("answerCallbackQuery").show_alert, true);
  assert.equal(h.find("sendMessage").length, 0);

  h.reset();
  await h.tap(ADMIN, "cd:s:1:p");
  assert.match(sentTo(h, 9)[0].text, /request #1 is now in progress/);
  const edited = h.last("editMessageText");
  assert.match(edited.text, /in progress/);
  assert.ok(!buttons(edited).some((b) => b.callback_data === "cd:s:1:p"));
  await h.tap(ADMIN, "cd:s:1:p");
  assert.match(h.last("answerCallbackQuery").text, /Already/);

  // Max 3 open.
  await h.dm(eve, "/request Second question about bridges");
  await h.dm(eve, "/request Third question about oracles");
  h.reset();
  await h.dm(eve, "/request Fourth question about stablecoins");
  assert.match(h.last("sendMessage").text, /3 open requests/);
  assert.equal(sentTo(h, 1).length, 0);

  // Admin list of all open.
  h.reset();
  await h.dm(ADMIN, "/requests");
  const all = h.last("sendMessage").text;
  assert.match(all, /OPEN COUNCIL REQUESTS/);
  assert.match(all, /#1[\s\S]*#2[\s\S]*#3/);

  // Answer delivers formatted reply and marks done.
  h.reset();
  await h.dm(ADMIN, "/answer 1 Unlocks <matter>.\nWatch the cliff.");
  const reply = sentTo(h, 9)[0];
  assert.match(reply.text, /^◆ <b>COUNCIL DESK<\/b> · Request #1/);
  assert.match(reply.text, /Unlocks &lt;matter&gt;\.\nWatch the cliff\./);
  assert.match(h.last("sendMessage").text, /Answer sent for request #1/);
  const row = h.env.DB.raw.prepare("SELECT status, answer FROM council_requests WHERE id = 1").get();
  assert.equal(row.status, "done");

  await h.dm(ADMIN, "/answer 99 hello");
  assert.match(h.last("sendMessage").text, /not found/);
  await h.dm(ADMIN, "/answer nope");
  assert.match(h.last("sendMessage").text, /Use:/);

  // Decline, then member list shows emojis.
  await h.tap(ADMIN, "cd:s:2:x");
  assert.match(sentTo(h, 9).at(-1).text, /#2 was declined/);
  assert.equal(buttons(h.last("editMessageText")).length, 0);
  h.reset();
  await h.dm(eve, "/requests");
  const mine = h.last("sendMessage").text;
  assert.match(mine, /MY REQUESTS/);
  assert.match(mine, /✅ <b>#1<\/b>/);
  assert.match(mine, /✖ <b>#2<\/b>/);
  assert.match(mine, /🕓 <b>#3<\/b>/);
  await h.tap(eve, "cd:m");
  assert.match(h.last("editMessageText").text, /MY REQUESTS/);
});

test("non-admins cannot use admin commands", async () => {
  const h = harness();
  await h.member(9, "council");
  await h.dm(user(9), "/adddeal Free | thing");
  await h.dm(user(9), "/answer 1 hi");
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM partner_deals").get().n, 0);
  assert.ok(!h.find("sendMessage").some((c) => /Deal #|Answer sent/.test(c.body.text)));
});

test("partner deals: add, notify Council, view with code, end", async () => {
  const h = harness();
  await h.member(9, "council");
  await h.member(10, "council");
  await h.member(11, "pro");

  await h.dm(ADMIN, "/adddeal only title");
  assert.match(h.last("sendMessage").text, /Use:/);
  await h.dm(ADMIN, "/adddeal T | D | ftp://bad");
  assert.match(h.last("sendMessage").text, /https/);

  h.reset();
  await h.dm(ADMIN, "/adddeal Ledger <Pro> | 20% off hardware & more | https://partner.example/x | TITAN20");
  assert.equal(sentTo(h, 9).length, 1);
  assert.equal(sentTo(h, 10).length, 1);
  assert.equal(sentTo(h, 11).length, 0);
  assert.match(sentTo(h, 9)[0].text, /New partner deal[\s\S]*Ledger &lt;Pro&gt;/);
  assert.equal(buttons(sentTo(h, 9)[0])[0].callback_data, "cd:v:1");
  assert.match(sentTo(h, 1).at(-1).text, /Deal #1 is live\. Told 2 Council members/);

  await h.dm(user(9), "/deals");
  const list = h.last("sendMessage");
  assert.match(list.text, /PARTNER DEALS[\s\S]*Ledger &lt;Pro&gt;/);
  assert.match(list.text, /not endorsements/);
  assert.ok(buttons(list).some((b) => b.callback_data === "cd:v:1"));

  await h.tap(user(9), "cd:v:1");
  const view = h.last("editMessageText");
  assert.match(view.text, /20% off hardware &amp; more/);
  assert.match(view.text, /<code>TITAN20<\/code>/);
  assert.match(view.text, /not endorsements/);
  assert.equal(buttons(view)[0].url, "https://partner.example/x");
  assert.ok(buttons(view).some((b) => b.callback_data === "hub"));

  await h.tap(user(11), "cd:v:1");
  assert.ok(!h.find("editMessageText").some((c) => c.body.chat_id === 11));

  await h.dm(ADMIN, "/enddeal 1");
  assert.match(h.last("sendMessage").text, /Deal #1 has ended/);
  await h.dm(ADMIN, "/enddeal 1");
  assert.match(h.last("sendMessage").text, /No active deal/);
  await h.tap(user(9), "cd:v:1");
  assert.match(h.last("editMessageText").text, /has ended/);
  await h.tap(user(9), "cd:d");
  assert.match(h.last("editMessageText").text, /No partner deals right now/);
});

test("home shows counts and navigation; hub lists the desk", async () => {
  const h = harness();
  await h.member(9, "council");
  await h.dm(ADMIN, "/adddeal A deal | Some details");
  await h.dm(user(9), "/request A real question about yields");
  await h.tap(user(9), "cd:home");
  const home = h.last("editMessageText");
  assert.match(home.text, /COUNCIL DESK/);
  assert.match(home.text, /Open requests: <b>1<\/b>/);
  assert.match(home.text, /Partner deals: <b>1<\/b>/);
  assert.deepEqual(buttons(home).map((b) => b.callback_data), ["cd:n", "cd:m", "cd:d", "hub"]);
  await h.tap(user(9), "cd:n");
  assert.match(h.last("editMessageText").text, /\/request/);
  assert.ok(buttons(h.last("editMessageText")).some((b) => b.callback_data === "cd:home"));
  await h.dm(user(9), "/hub");
  assert.ok(buttons(h.last("sendMessage")).some((b) => b.callback_data === "cd:home" && b.text === "♛ Council desk"));
});
