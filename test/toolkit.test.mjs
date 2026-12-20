import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";
import { money, parsePrice } from "../src/bot/premium/toolkit.js";

const PRICES = {
  bitcoin: { usd: 97000.5, usd_24h_change: 2.345 },
  ethereum: { usd: 3400.12, usd_24h_change: -1.2 },
  "the-open-network": { usd: 5.5, usd_24h_change: 0.5 },
  solana: { usd: 190, usd_24h_change: -3 },
  notcoin: { usd: 0.00612, usd_24h_change: 10 },
};

function setup() {
  const h = harness();
  h.urls = [];
  h.http["coingecko"] = (u) => {
    h.urls.push(u);
    const ids = new URL(u).searchParams.get("ids").split(",");
    return Object.fromEntries(ids.filter((i) => PRICES[i]).map((i) => [i, PRICES[i]]));
  };
  return h;
}
const alerts = (h, id) => h.env.DB.prepare("SELECT * FROM price_alerts WHERE user_id = ? ORDER BY id").bind(id).all().results;

test("helpers format prices and parse alert numbers", () => {
  assert.equal(money(97000.5), "$97,001");
  assert.equal(money(5.5), "$5.50");
  assert.equal(money(0.00612), "$0.00612");
  assert.equal(parsePrice("65,000"), 65000);
  assert.equal(parsePrice("$65k"), 65000);
  assert.equal(parsePrice("0.5"), 0.5);
  for (const bad of ["0", "-5", "abc", "", "1e5", "NaN"]) assert.equal(parsePrice(bad), null, bad);
});

test("non-members get the Pro upsell for commands and buttons", async () => {
  const h = setup();
  h.member(7, "scout");
  await h.dm(user(7), "/prices");
  assert.match(h.last("sendMessage").text, /Pro and above/);
  h.reset();
  await h.tap(user(7), "tk:home");
  assert.match(h.last("sendMessage").text, /Pro and above/);
  assert.equal(h.find("editMessageText").length, 0);
  assert.equal(h.urls.length, 0);
});

test("/prices shows defaults, then the watchlist, with change arrows and the disclaimer", async () => {
  const h = setup();
  h.member(8, "pro");
  await h.dm(user(8), "/prices");
  let msg = h.last("sendMessage");
  assert.match(msg.text, /◆ <b>WEB3 TOOLKIT<\/b>/);
  assert.match(msg.text, /BTC\s+\$97,001\s+▲ 2\.35%/);
  assert.match(msg.text, /ETH\s+\$3,400\.12\s+▼ 1\.20%/);
  assert.match(msg.text, /Showing defaults/);
  assert.match(msg.text, /Prices from CoinGecko\. Education only\. Not financial advice\./);
  const data = msg.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(data, ["tk:p", "tk:a", "hub"]);
  assert.match(h.urls[0], /ids=bitcoin,ethereum,the-open-network,solana&vs_currencies=usd&include_24hr_change=true/);

  await h.dm(user(8), "/watch NOT $btc");
  assert.match(h.last("sendMessage").text, /Watchlist: <b>NOT, BTC<\/b>/);
  await h.dm(user(8), "/prices");
  msg = h.last("sendMessage");
  assert.match(msg.text, /NOT\s+\$0\.00612/);
  assert.doesNotMatch(msg.text, /ETH|Showing defaults/);

  await h.dm(user(8), "/unwatch not");
  assert.match(h.last("sendMessage").text, /Removed <b>NOT<\/b>/);
  await h.dm(user(8), "/unwatch not");
  assert.match(h.last("sendMessage").text, /not on your watchlist/);
});

test("watch rejects unknown symbols kindly, escapes input and caps at 15", async () => {
  const h = setup();
  h.member(9, "pro");
  await h.dm(user(9), "/watch <b>pepe</b>");
  assert.match(h.last("sendMessage").text, /I don't know <b>&lt;B&gt;PEPE&lt;\/B&gt;<\/b> yet\. Try one of: BTC, ETH/);
  await h.dm(user(9), "/watch btc eth ton sol usdt usdc bnb xrp ada doge avax dot link pol arb");
  assert.match(h.last("sendMessage").text, /Added/);
  await h.dm(user(9), "/watch op");
  assert.match(h.last("sendMessage").text, /up to 15 coins/);
  assert.equal(h.env.DB.prepare("SELECT COUNT(*) n FROM watchlist WHERE user_id = 9").first().n, 15);
});

test("price outage is handled gracefully", async () => {
  const h = setup();
  h.member(10, "pro");
  h.http["coingecko"] = () => { throw new Error("down"); };
  await h.dm(user(10), "/prices");
  assert.match(h.last("sendMessage").text, /Prices are unavailable right now, try again in a minute\./);
});

test("alerts: validation, max 10, list and remove", async () => {
  const h = setup();
  h.member(11, "pro");
  await h.dm(user(11), "/alert");
  assert.match(h.last("sendMessage").text, /Create an alert like this/);
  await h.dm(user(11), "/alert doge sideways 1");
  assert.match(h.last("sendMessage").text, /above<\/b> or <b>below/);
  await h.dm(user(11), "/alert btc above -3");
  assert.match(h.last("sendMessage").text, /number above 0/);
  await h.dm(user(11), "/alert foo above 3");
  assert.match(h.last("sendMessage").text, /I don't know/);
  assert.equal(alerts(h, 11).length, 0);

  await h.dm(user(11), "/alert BTC above 100k");
  assert.match(h.last("sendMessage").text, /Alert set: <b>BTC<\/b> above \$100,000/);
  for (let i = 1; i < 10; i++) await h.dm(user(11), `/alert eth below ${1000 + i}`);
  await h.dm(user(11), "/alert eth below 1");
  assert.match(h.last("sendMessage").text, /10 active alerts/);
  assert.equal(alerts(h, 11).length, 10);

  await h.dm(user(11), "/alerts");
  const msg = h.last("sendMessage");
  assert.match(msg.text, /PRICE ALERTS/);
  const first = alerts(h, 11)[0].id;
  assert.ok(msg.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `tk:x:${first}`));

  // Another user cannot remove someone else's alert.
  h.member(12, "council");
  await h.tap(user(12), `tk:x:${first}`);
  assert.equal(alerts(h, 11)[0].active, 1);

  h.reset();
  await h.tap(user(11), `tk:x:${first}`);
  assert.equal(alerts(h, 11)[0].active, 0);
  assert.doesNotMatch(h.last("editMessageText").text, /100,000/);
  await h.tap(user(11), "tk:a");
  assert.match(h.last("editMessageText").text, /9\/10 active/);
  await h.tap(user(11), "tk:p");
  assert.match(h.last("editMessageText").text, /WEB3 TOOLKIT/);
});

test("hourly fires met alerts once in one batched request and drops lapsed members", async () => {
  const h = setup();
  h.member(20, "pro");
  h.member(21, "pro");
  await h.dm(user(20), "/alert btc above 90000");   // fires (97000)
  await h.dm(user(20), "/alert eth below 3000");    // not met (3400)
  await h.dm(user(20), "/alert sol below 200");     // fires (190)
  await h.dm(user(21), "/alert ton above 1");       // lapsed member
  h.env.DB.prepare("UPDATE users SET sub_until = 1000 WHERE id = 21").run();
  h.reset();
  h.urls.length = 0;

  const start = Date.UTC(2026, 11, 20, 10);
  await h.runHours(start, 1);
  const tk = h.urls.filter((u) => u.includes("coingecko"));
  assert.equal(tk.length, 1);
  assert.match(tk[0], /ids=bitcoin,ethereum,solana&/);

  const dms = h.find("sendMessage").filter((c) => c.body.chat_id === 20 && /🔔/.test(c.body.text));
  assert.equal(dms.length, 2);
  assert.match(dms[0].body.text, /🔔 <b>BTC<\/b> is above \$90,000/);
  assert.match(dms[0].body.text, /Now: <b>\$97,001<\/b>/);
  assert.match(dms[0].body.text, /Set again/);
  assert.equal(h.find("sendMessage").filter((c) => c.body.chat_id === 21).length, 0);

  const a = alerts(h, 20);
  assert.deepEqual(a.map((r) => r.active), [0, 1, 0]);
  assert.ok(a[0].triggered_at > 0 && a[1].triggered_at === null);
  assert.equal(alerts(h, 21)[0].active, 0);
  assert.equal(alerts(h, 21)[0].triggered_at, null);

  // One-shot: the next hour sends nothing new.
  h.reset();
  await h.runHours(start + 3600000, 1);
  assert.equal(h.find("sendMessage").filter((c) => /🔔/.test(c.body.text || "")).length, 0);
});

test("hourly survives a price outage and leaves alerts active", async () => {
  const h = setup();
  h.member(30, "pro");
  await h.dm(user(30), "/alert btc above 1");
  h.http["coingecko"] = () => { throw new Error("down"); };
  const mod = (await import("../src/bot/premium/toolkit.js")).default;
  const res = await mod.hourly(h.env, { admins: new Set() }, new Date(), "x");
  assert.equal(res.error, "prices unavailable");
  assert.equal(alerts(h, 30)[0].active, 1);
});
