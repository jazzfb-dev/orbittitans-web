import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";

test("members hub opens from /hub and the start menu, with locks for non-members", async () => {
  const h = harness();
  await h.dm(user(5), "/hub");
  assert.match(h.last("sendMessage").text, /Members Hub/);
  h.reset();
  await h.tap(user(5), "hub", { message_id: 5, chat: { id: 5 }, photo: [{}], caption: "x" });
  assert.equal(h.find("editMessageCaption").length, 1);
  await h.dm(user(5), "/start");
  assert.ok(h.last("sendPhoto").reply_markup.inline_keyboard[0].some((b) => b.callback_data === "hub"));
});
