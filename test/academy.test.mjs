import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";
import academy from "../src/bot/premium/academy.js";

const { TRACKS } = academy;
const buttons = (body) => body.reply_markup.inline_keyboard.flat();
const datas = (body) => buttons(body).map((b) => b.callback_data).filter(Boolean);
const words = (html) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
const passAll = async (h, u, track) => { for (const l of track.lessons) await h.tap(u, `ac:a:${l.id}:${l.ok}`); };

test("lesson content is complete and well formed", () => {
  assert.deepEqual(TRACKS.map((t) => [t.key, t.tier, t.lessons.length]), [["f", "scout", 6], ["d", "pro", 6], ["s", "pro", 6]]);
  for (const t of TRACKS) for (const l of t.lessons) {
    assert.match(l.id, new RegExp(`^${t.key}[1-6]$`));
    assert.equal(l.opts.length, 3);
    assert.ok(l.ok >= 0 && l.ok < 3 && l.why && l.q);
    const n = words(l.body);
    assert.ok(n >= 70 && n <= 160, `${l.id} has ${n} words`);
  }
});

test("/academy shows tracks with progress and locks for scouts", async () => {
  const h = harness();
  h.member(10, "scout");
  await h.dm(user(10), "/academy");
  const msg = h.last("sendMessage");
  assert.match(msg.text, /TITAN ACADEMY/);
  assert.match(msg.text, /Foundations<\/b> {2}0\/6/);
  assert.match(msg.text, /🔒 <b>DeFi/);
  assert.ok(datas(msg).includes("hub"));
  assert.ok(buttons(msg).some((b) => b.text === "🔒 Security"));
});

test("non-members get the upsell for /academy and the hub button", async () => {
  const h = harness();
  await h.dm(user(11), "/academy");
  assert.match(h.last("sendMessage").text, /Scout and above/);
  h.reset();
  await h.tap(user(11), "ac:home");
  assert.match(h.last("sendMessage").text, /Scout and above/);
  assert.equal(h.find("editMessageText").length, 0);
});

test("scouts are blocked from pro tracks, lessons and answers", async () => {
  const h = harness();
  h.member(12, "scout");
  for (const data of ["ac:t:d", "ac:l:s3", "ac:a:d1:0"]) {
    h.reset();
    await h.tap(user(12), data);
    assert.match(h.last("sendMessage").text, /Pro and above/, data);
    assert.equal(h.find("editMessageText").length, 0);
    assert.equal(h.find("answerCallbackQuery").length, 1);
  }
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) n FROM academy_progress").get().n, 0);
});

test("lesson flow: wrong answer, try again, correct, next lesson", async () => {
  const h = harness();
  h.member(13, "scout");
  const l = TRACKS[0].lessons[0];
  await h.tap(user(13), "ac:t:f");
  assert.ok(datas(h.last("editMessageText")).includes("ac:l:f1"));
  await h.tap(user(13), "ac:l:f1");
  const view = h.last("editMessageText");
  assert.match(view.text, /What a blockchain is/);
  assert.match(view.text, /Not financial advice/);
  assert.deepEqual(datas(view).slice(0, 3), ["ac:a:f1:0", "ac:a:f1:1", "ac:a:f1:2"]);

  await h.tap(user(13), `ac:a:f1:${(l.ok + 1) % 3}`);
  let res = h.last("editMessageText");
  assert.match(res.text, /Not quite/);
  assert.ok(datas(res).includes("ac:l:f1"));

  await h.tap(user(13), `ac:a:f1:${l.ok}`);
  res = h.last("editMessageText");
  assert.match(res.text, /✅/);
  assert.ok(buttons(res).some((b) => b.text === "Next lesson ›" && b.callback_data === "ac:l:f2"));

  await h.tap(user(13), "ac:t:f");
  assert.match(h.last("editMessageText").text, /✓ 1\. What a blockchain is/);
  await h.dm(user(13), "/academy");
  assert.match(h.last("sendMessage").text, /Foundations<\/b> {2}1\/6/);
});

test("finishing a track celebrates once with a share link", async () => {
  const h = harness();
  h.member(14, "scout");
  const f = TRACKS[0];
  await passAll(h, user(14), f);
  const done = h.last("editMessageText");
  assert.match(done.text, /Foundations complete!/);
  const share = buttons(done).find((b) => b.url);
  assert.ok(share.url.startsWith("https://t.me/share/url?url=https://t.me/ObritTitansBot&text="));
  // Re-answering does not celebrate again.
  await h.tap(user(14), `ac:a:f6:${f.lessons[5].ok}`);
  assert.doesNotMatch(h.last("editMessageText").text, /complete!/);
  await h.dm(user(14), "/academy");
  assert.match(h.last("sendMessage").text, /6\/6 ✓/);
  await h.tap(user(14), "ac:t:f");
  assert.ok(buttons(h.last("editMessageText")).some((b) => b.url?.includes("share")));
});

test("pro members can work through DeFi and Security; every lesson renders", async () => {
  const h = harness();
  h.member(15, "pro");
  for (const t of TRACKS) for (const l of t.lessons) {
    await h.tap(user(15), `ac:l:${l.id}`);
    assert.match(h.last("editMessageText").text, new RegExp(l.title.split(":")[0]));
  }
  await passAll(h, user(15), TRACKS[1]);
  assert.match(h.last("editMessageText").text, /DeFi complete!/);
  await h.tap(user(15), "ac:home");
  const home = h.last("editMessageText");
  assert.match(home.text, /DeFi<\/b> {2}6\/6 ✓/);
  assert.match(home.text, /Security<\/b> {2}0\/6/);
});

test("photo messages are edited via caption, and bad data is handled", async () => {
  const h = harness();
  h.member(16, "council");
  await h.tap(user(16), "ac:home", { message_id: 5, chat: { id: 16 }, photo: [{}], caption: "x" });
  assert.equal(h.find("editMessageCaption").length, 1);
  h.reset();
  for (const data of ["ac:l:z9", "ac:t:q", "ac:a:f1:7", "ac:a:f1:x", "ac:zz"]) await h.tap(user(16), data);
  assert.equal(h.find("editMessageText").length, 0);
  assert.equal(h.find("answerCallbackQuery").length, 5);
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) n FROM academy_progress").get().n, 0);
});

test("lessons tapped from a photo message never overflow the 1024-char caption", async () => {
  const h = harness();
  h.member(17, "pro");
  for (const t of TRACKS) for (const l of t.lessons) {
    h.reset();
    await h.tap(user(17), `ac:l:${l.id}`, { message_id: 9, chat: { id: 17 }, photo: [{}], caption: "x" });
    const cap = h.last("editMessageCaption");
    if (cap) assert.ok(cap.caption.length <= 1024);
    else {
      assert.equal(h.last("deleteMessage").message_id, 9);
      assert.match(h.last("sendMessage").text, new RegExp(l.title.split(":")[0]));
    }
  }
  // Force an over-long lesson to exercise the fallback path.
  const l = TRACKS[0].lessons[0];
  const body = l.body;
  l.body = body + "\n\n" + "More detail. ".repeat(60);
  try {
    h.reset();
    await h.tap(user(17), "ac:l:f1", { message_id: 9, chat: { id: 17 }, photo: [{}], caption: "x" });
    assert.equal(h.find("editMessageCaption").length, 0);
    assert.equal(h.last("deleteMessage").message_id, 9);
    assert.match(h.last("sendMessage").text, /More detail/);
  } finally { l.body = body; }
});
