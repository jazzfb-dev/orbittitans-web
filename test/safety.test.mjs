import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, user } from "./helpers.mjs";
import { buildChecks, detectChain, runScan, validateAddress } from "../src/web/scanner-core.js";
import { handle, validateReport } from "../src/web/safety.js";
import { formatScan, scanCommand } from "../src/bot/scan.js";

const ADDR = "0x1111111111111111111111111111111111111111";
const ADDR2 = "0x2222222222222222222222222222222222222222";
const ADDR3 = "0x3333333333333333333333333333333333333333";
const ADDR4 = "0x4444444444444444444444444444444444444444";
const TON_ADDR = "EQ" + "A".repeat(46);
const C = { site: "https://x.dev", bot: "ObritTitansBot", channel: "OrbitTitans_Intel", group: "OrbitVault_web" };

const cleanGoPlus = (addr = ADDR) => ({
  code: 1,
  result: {
    [addr]: {
      token_name: "Example", token_symbol: "EX", is_honeypot: "0", cannot_buy: "0", cannot_sell_all: "0",
      buy_tax: "0", sell_tax: "0.01", slippage_modifiable: "0", personal_slippage_modifiable: "0",
      is_mintable: "0", transfer_pausable: "0", is_blacklisted: "0", owner_change_balance: "0",
      selfdestruct: "0", hidden_owner: "0", can_take_back_ownership: "0",
      owner_address: "0x0000000000000000000000000000000000000000",
      is_open_source: "1", is_proxy: "0", holder_count: "5000",
      holders: [{ address: ADDR2, percent: "0.10" }, { address: ADDR3, percent: "0.05" }],
      lp_holders: [{ address: ADDR4, percent: "0.90", is_locked: "1" }],
    },
  },
});
const dexPair = (addr = ADDR, chainId = "ethereum") => ({
  pairs: [{
    chainId, pairCreatedAt: Date.now() - 90 * 86400000,
    liquidity: { usd: 250000 },
    baseToken: { address: addr, name: "Example", symbol: "EX" },
    quoteToken: { address: ADDR2, name: "Wrapped Ether", symbol: "WETH" },
  }],
});
const cleanHoneypot = () => ({
  token: { name: "Example", symbol: "EX", totalHolders: 5000 },
  simulationSuccess: true, honeypotResult: { isHoneypot: false },
  simulationResult: { buyTax: 0, sellTax: 1 },
  contractCode: { openSource: true, isProxy: false },
});
// Wire mocked upstreams into the harness; records fetched URLs.
function mockUpstream(h, { goplus = () => cleanGoPlus(), dex = () => dexPair(), honeypot = () => cleanHoneypot() } = {}) {
  const urls = [];
  h.http["api.gopluslabs.io"] = (u) => { urls.push(u); return goplus(u); };
  h.http["api.dexscreener.com"] = (u) => { urls.push(u); return dex(u); };
  h.http["api.honeypot.is"] = (u) => { urls.push(u); return honeypot(u); };
  return urls;
}
const req = (path, init) => new Request(`https://x.dev${path}`, init);
const postJson = (path, body, headers = {}) => req(path, {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});

/* ---------- address validation ---------- */

test("validateAddress accepts EVM/TON forms and rejects junk and SSRF bait", () => {
  assert.deepEqual(validateAddress("ethereum", "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD"),
    { chain: "ethereum", address: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" });
  assert.deepEqual(validateAddress("bsc", ADDR), { chain: "bnb", address: ADDR });
  assert.deepEqual(validateAddress("ton", TON_ADDR), { chain: "ton", address: TON_ADDR });
  assert.deepEqual(validateAddress("ton", "0:" + "AB".repeat(32)), { chain: "ton", address: "0:" + "ab".repeat(32) });
  for (const [chain, addr] of [
    ["ethereum", "0x123"], ["ethereum", ADDR.slice(2)], ["solana", ADDR], ["", ADDR],
    ["ethereum", "https://evil.example/" + ADDR], ["ethereum", ADDR + "@evil.example"],
    ["ethereum", ADDR + "?contract_addresses=x"], ["ton", ADDR], ["ethereum", TON_ADDR],
    ["ton", "EQ" + "A".repeat(45) + "!"], ["ton", "2:" + "a".repeat(64)],
    ["ethereum", null], ["ethereum", 42], ["ethereum", "  "],
  ]) assert.equal(validateAddress(chain, addr), null, `${chain} ${addr}`);
  assert.equal(detectChain(ADDR), "ethereum");
  assert.equal(detectChain(TON_ADDR), "ton");
  assert.equal(detectChain("hello"), null);
});

/* ---------- normalisation ---------- */

test("clean-ish token: grey (never green/safe), all checks present", async () => {
  const h = harness(); mockUpstream(h);
  const r = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.level, "grey");
  assert.match(r.summary, /No major flags found/);
  assert.match(r.summary, /not a safety guarantee/);
  assert.deepEqual(r.checks.map((c) => c.id),
    ["honeypot", "buy_tax", "sell_tax", "tax_changeable", "owner_powers", "ownership",
     "liquidity", "pair_age", "holders_top10", "open_source", "proxy"]);
  assert.ok(r.checks.every((c) => c.status === "pass"));
  assert.match(r.disclaimer, /NFA/);
  assert.doesNotMatch(JSON.stringify(r), /safe to buy|100x|gem/i);
});

test("honeypot, extreme sell tax and owner powers are red flags", async () => {
  const h = harness();
  mockUpstream(h, {
    goplus: () => ({ code: 1, result: { [ADDR]: {
      token_name: "<script>alert(1)</script>", token_symbol: "EVIL",
      is_honeypot: "1", buy_tax: "0.05", sell_tax: "0.99",
      slippage_modifiable: "1", is_mintable: "1", transfer_pausable: "1",
      is_blacklisted: "1", hidden_owner: "1", can_take_back_ownership: "1",
      owner_address: ADDR2, is_open_source: "0", is_proxy: "1",
      holders: [{ percent: "0.95" }], lp_holders: [{ percent: "1", is_locked: "0" }],
    } } }),
    dex: () => ({ pairs: [{ chainId: "ethereum", pairCreatedAt: Date.now() - 3600000,
      liquidity: { usd: 800 }, baseToken: { address: ADDR }, quoteToken: { address: ADDR2 } }] }),
  });
  const r = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.level, "red");
  const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
  assert.equal(byId.honeypot.status, "fail");
  assert.equal(byId.sell_tax.status, "fail");
  assert.match(byId.sell_tax.detail, /99%/);
  assert.match(byId.owner_powers.detail, /mint/);
  assert.match(byId.owner_powers.detail, /hidden owner/);
  assert.equal(byId.ownership.status, "fail");
  assert.equal(byId.liquidity.status, "fail");
  assert.equal(byId.holders_top10.status, "fail");
  assert.equal(byId.open_source.status, "fail");
  assert.equal(byId.proxy.status, "fail");
});

test("unknown data stays unknown: unindexed token and upstream outage", async () => {
  const h = harness();
  mockUpstream(h, { goplus: () => ({ code: 1, result: {} }), dex: () => { throw new Error("down"); },
    honeypot: () => { throw new Error("down"); } });
  const r = await runScan(h.env, { chain: "base", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.level, "grey");
  assert.equal(r.lowData, true); // grey low-data guard: must not look clean
  assert.match(r.summary, /Not enough data/);
  assert.ok(r.checks.every((c) => c.status === "unknown"));
  // Not cached: a retry can succeed straight away.
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM scan_cache").get().n, 0);

  const h2 = harness();
  mockUpstream(h2, { goplus: () => { throw new Error("down"); }, dex: () => { throw new Error("down"); },
    honeypot: () => { throw new Error("down"); } });
  await assert.rejects(runScan(h2.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" }),
    (e) => e.code === "upstream" && e.status === 502);
});

test("TON scan uses the TON endpoint, no DexScreener, defensive field shapes", async () => {
  const h = harness();
  const urls = mockUpstream(h, {
    goplus: () => ({ code: 1, result: { [TON_ADDR]: {
      token_name: "TonExample", token_symbol: "TEX",
      mintable: { status: "1" }, admin_address: null,
      holders: [{ percent: "0.2" }],
    } } }),
    dex: () => { throw new Error("must not be called for TON"); },
  });
  const r = await runScan(h.env, { chain: "ton", address: TON_ADDR, ip: "1.2.3.4" });
  assert.ok(urls.every((u) => u.startsWith("https://api.gopluslabs.io/api/v1/ton/token_security?contract_addresses=")));
  const byId = Object.fromEntries(r.checks.map((c) => [c.id, c]));
  assert.equal(byId.owner_powers.status, "fail"); // mintable object shape
  assert.equal(byId.ownership.status, "pass"); // admin renounced
  assert.equal(byId.liquidity.status, "unknown");
  assert.equal(byId.honeypot.status, "unknown"); // not reported on TON shape
  assert.equal(r.level, "amber");
});

test("buildChecks: percent-style tax and wrong-chain pairs are handled", async () => {
  const checks = buildChecks("ethereum", { buy_tax: "5", sell_tax: "25" }, { pair: null });
  const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.match(byId.buy_tax.detail, /5%/);
  assert.equal(byId.sell_tax.severity, "red");
  assert.equal(byId.liquidity.status, "fail"); // no pair found
  // A pair for the same address on a different chain must not count.
  const h = harness();
  mockUpstream(h, { dex: () => dexPair(ADDR, "bsc") });
  const r = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.checks.find((c) => c.id === "liquidity").status, "fail");
  assert.match(r.checks.find((c) => c.id === "liquidity").detail, /No trading pair/);
});

/* ---------- cache + rate limits ---------- */

test("cache serves repeats for an hour without burning the free limit", async () => {
  const h = harness();
  let goplusCalls = 0;
  mockUpstream(h, { goplus: (u) => { goplusCalls++; return cleanGoPlus(u.split("=").pop()); } });
  const first = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "9.9.9.9" });
  const second = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "9.9.9.9" });
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(goplusCalls, 1);
});

test("free limit is 3/day per IP and per user; Pro is unlimited", async () => {
  const h = harness();
  mockUpstream(h, {
    goplus: (u) => cleanGoPlus(u.split("=").pop()),
    dex: (u) => dexPair(u.split("/").pop()),
  });
  for (const addr of [ADDR, ADDR2, ADDR3])
    await runScan(h.env, { chain: "ethereum", address: addr, ip: "5.5.5.5" });
  await assert.rejects(runScan(h.env, { chain: "ethereum", address: ADDR4, ip: "5.5.5.5" }),
    (e) => e.code === "rate_limited" && e.status === 429);
  // A different IP is unaffected; the same user id is capped in the bot.
  await runScan(h.env, { chain: "ethereum", address: ADDR4, ip: "6.6.6.6" });
  h.member(7, "scout");
  for (const addr of [ADDR, ADDR2, ADDR3])
    await runScan(h.env, { chain: "bnb", address: addr, userId: 7 });
  await assert.rejects(runScan(h.env, { chain: "bnb", address: ADDR4, userId: 7 }),
    (e) => e.code === "rate_limited");
  h.member(8, "pro");
  for (const addr of [ADDR, ADDR2, ADDR3, ADDR4])
    await runScan(h.env, { chain: "base", address: addr, userId: 8 });
});

/* ---------- web handler ---------- */

test("pages render with disclaimer, form and no trading language", async () => {
  const h = harness();
  for (const [path, needle] of [["/scanner", "scan-form"], ["/scams", "Admins never DM first"], ["/how-we-vet", "No paid placements"]]) {
    const res = await handle(req(path), h.env, C, new URL(`https://x.dev${path}`));
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, new RegExp(needle));
    assert.match(html, /NFA\. Education and research only/);
    assert.doesNotMatch(html, /safe to buy|100x|presale/i);
  }
  const vet = await (await handle(req("/how-we-vet"), h.env, C, new URL("https://x.dev/how-we-vet"))).text();
  assert.match(vet, /Team holdings/);
  assert.equal(await handle(req("/nope"), h.env, C, new URL("https://x.dev/nope")), null);
});

test("POST /api/scan status codes: 200, 400, 429, 502", async () => {
  const h = harness();
  mockUpstream(h, { goplus: (u) => cleanGoPlus(u.split("=").pop()), dex: (u) => dexPair(u.split("/").pop()) });
  const ip = { "cf-connecting-ip": "7.7.7.7" };
  let res = await handle(postJson("/api/scan", { chain: "ethereum", address: ADDR }, ip), h.env, C, new URL("https://x.dev/api/scan"));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).level, "grey");
  res = await handle(postJson("/api/scan", { chain: "ethereum", address: "https://evil.example" }, ip), h.env, C, new URL("https://x.dev/api/scan"));
  assert.equal(res.status, 400);
  res = await handle(req("/api/scan"), h.env, C, new URL("https://x.dev/api/scan"));
  assert.equal(res.status, 405);
  for (const addr of [ADDR2, ADDR3])
    await handle(postJson("/api/scan", { chain: "ethereum", address: addr }, ip), h.env, C, new URL("https://x.dev/api/scan"));
  res = await handle(postJson("/api/scan", { chain: "ethereum", address: ADDR4 }, ip), h.env, C, new URL("https://x.dev/api/scan"));
  assert.equal(res.status, 429);

  const h2 = harness();
  mockUpstream(h2, { goplus: () => { throw new Error("down"); }, dex: () => { throw new Error("down"); },
    honeypot: () => { throw new Error("down"); } });
  res = await handle(postJson("/api/scan", { chain: "ethereum", address: ADDR }, ip), h2.env, C, new URL("https://x.dev/api/scan"));
  assert.equal(res.status, 502);
});

test("scam board: seed + DB alerts escaped; reports stored, never published", async () => {
  const h = harness();
  h.env.DB.prepare("INSERT INTO scam_alerts (title, body, severity, created_at, active) VALUES (?, ?, 'high', 1, 1)")
    .bind("<script>alert(1)</script>", "Body & <b>bold</b>").run();
  const html = await (await handle(req("/scams"), h.env, C, new URL("https://x.dev/scams"))).text();
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  const api = await (await handle(req("/api/scams"), h.env, C, new URL("https://x.dev/api/scams"))).json();
  assert.ok(api.alerts.length >= 5);
  assert.equal(api.alerts[0].id, "seed-fake-accounts");

  const ip = { "cf-connecting-ip": "8.8.8.8" };
  let res = await handle(postJson("/api/scams/report",
    { reporter: "@ada", details: "Fake admin @OrbitTitansSupport DM'd me a verify link." }, ip),
    h.env, C, new URL("https://x.dev/api/scams/report"));
  assert.equal(res.status, 201);
  const row = h.env.DB.raw.prepare("SELECT * FROM scam_reports").get();
  assert.equal(row.status, "new");
  const after = await (await handle(req("/api/scams"), h.env, C, new URL("https://x.dev/api/scams"))).json();
  assert.doesNotMatch(JSON.stringify(after), /OrbitTitansSupport/); // not auto-published

  res = await handle(postJson("/api/scams/report", { details: "short" }, ip), h.env, C, new URL("https://x.dev/api/scams/report"));
  assert.equal(res.status, 400);
  for (let i = 0; i < 4; i++)
    await handle(postJson("/api/scams/report", { details: `Report number ${i} with enough detail.` }, ip),
      h.env, C, new URL("https://x.dev/api/scams/report"));
  res = await handle(postJson("/api/scams/report", { details: "One report too many today." }, ip),
    h.env, C, new URL("https://x.dev/api/scams/report"));
  assert.equal(res.status, 429);
});

test("validateReport trims, caps and rejects bad shapes", () => {
  assert.ok(validateReport(null).error);
  assert.ok(validateReport({ details: "too short" }).error);
  assert.ok(validateReport({ details: 123456789012 }).error);
  const ok = validateReport({ reporter: " @ada ", details: "x".repeat(3000) });
  assert.equal(ok.reporter, "@ada");
  assert.equal(ok.details.length, 2000);
  assert.equal(validateReport({ details: "a long enough report" }).reporter, null);
});

/* ---------- bot ---------- */

test("formatScan escapes token names, carries NFA, no buy language", () => {
  const text = formatScan({
    chain: "ethereum", chainLabel: "Ethereum", address: ADDR,
    token: { name: "<b>Evil</b> & Co", symbol: "EV<IL" },
    level: "red", summary: "Serious risk flags found.",
    checks: [{ id: "honeypot", label: "Honeypot / sell block", status: "fail", detail: "Flagged." }],
  }, "https://x.dev");
  assert.match(text, /&lt;b&gt;Evil&lt;\/b&gt; &amp; Co/);
  assert.match(text, /NFA · education only/);
  assert.match(text, /https:\/\/x\.dev\/scanner/);
  assert.doesNotMatch(text, /safe to buy|100x|gem|presale|swap/i);
  assert.ok(text.length <= 4096);
});

test("/scan command: usage, auto-detect, flags reply, rate limit", async () => {
  const h = harness();
  mockUpstream(h, { goplus: (u) => cleanGoPlus(u.split("=").pop()), dex: (u) => dexPair(u.split("/").pop()) });
  const m = (id) => ({ message_id: 5, from: user(id), chat: { id, type: "private" } });
  await scanCommand(h.env, C, m(11), "");
  assert.match(h.last("sendMessage").text, /Use: \/scan/);
  await scanCommand(h.env, C, m(11), "not-an-address");
  assert.match(h.last("sendMessage").text, /does not look like/);
  await scanCommand(h.env, C, m(11), ADDR); // defaults to ethereum
  assert.match(h.last("sendMessage").text, /Risk scan/);
  assert.match(h.last("sendMessage").text, /NFA/);
  assert.equal(h.last("sendMessage").reply_markup.inline_keyboard[0][0].url, "https://x.dev/scanner");
  await scanCommand(h.env, C, m(11), `${ADDR2} base`);
  assert.match(h.last("sendMessage").text, /Base/);
  await scanCommand(h.env, C, m(11), ADDR3);
  await scanCommand(h.env, C, m(11), ADDR4); // 4th distinct scan today
  assert.match(h.last("sendMessage").text, /Free limit reached/);
});

test("fallback sources answer when GoPlus/DexScreener refuse", async () => {
  const h = harness();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("honeypot.is")) return Response.json({
      token: { name: "Fallback", symbol: "FB", totalHolders: 1234 },
      simulationSuccess: true, honeypotResult: { isHoneypot: false },
      simulationResult: { buyTax: 0, sellTax: 25 },
      contractCode: { openSource: true, isProxy: false },
    });
    if (u.includes("geckoterminal")) return Response.json({ data: [{ attributes: {
      reserve_in_usd: "120000", pool_created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
    } }] });
    return new Response("blocked", { status: 403 });
  };
  try {
    const r = await runScan(h.env, { chain: "ethereum", address: ADDR2, ip: "9.9.9.9" });
    assert.equal(r.token.symbol, "FB");
    assert.ok(r.sources.includes("Honeypot.is") && r.sources.includes("GeckoTerminal"));
    assert.equal(r.checks.find((c) => c.id === "sell_tax").status, "fail"); // 25% tax
    assert.equal(r.checks.find((c) => c.id === "liquidity").status, "pass");
  } finally { globalThis.fetch = realFetch; }
});

/* ---------- trust-check fixes (20 Dec 2026) ---------- */

test("holders: burn/locked excluded, contract custody amber, wallet concentration red", () => {
  const byId = (g) => Object.fromEntries(buildChecks("bnb", g, { pair: null }).map((c) => [c.id, c]));
  // CAKE shape: 94% at dead address (locked) — must not false-red.
  let c = byId({ holders: [
    { address: "0x000000000000000000000000000000000000dead", percent: "0.94", is_locked: 1, is_contract: 0 },
    { address: ADDR2, percent: "0.01", is_locked: 0, is_contract: 0 },
  ], holder_count: "100000" }).holders_top10;
  assert.equal(c.status, "pass");
  assert.match(c.detail, /Burn\/locked holders \(94%\) excluded/);
  // cbBTC/AERO shape: >80% in custody/escrow contracts — amber, not red.
  c = byId({ holders: [
    { address: ADDR2, percent: "0.90", is_locked: 0, is_contract: 1 },
    { address: ADDR3, percent: "0.02", is_locked: 0, is_contract: 0 },
  ] }).holders_top10;
  assert.equal(c.status, "fail"); assert.equal(c.severity, "amber");
  assert.match(c.detail, /only about 2% sits in plain wallets/);
  // Scam shape: >80% in plain wallets — still red.
  c = byId({ holders: [
    { address: ADDR2, percent: "0.85", is_locked: 0, is_contract: 0 },
    { address: ADDR3, percent: "0.05", is_locked: 0, is_contract: 1 },
  ] }).holders_top10;
  assert.equal(c.status, "fail"); assert.equal(c.severity, "red");
  // Locked team wallet excluded from the red figure.
  c = byId({ holders: [
    { address: ADDR2, percent: "0.85", is_locked: 1, is_contract: 0 },
    { address: ADDR3, percent: "0.05", is_locked: 0, is_contract: 0 },
  ] }).holders_top10;
  assert.equal(c.status, "pass");
});

test("owner powers: edit-balances alone amber, red with hard flags", () => {
  const sev = (g) => buildChecks("ethereum", g, { pair: null }).find((c) => c.id === "owner_powers").severity;
  assert.equal(sev({ owner_change_balance: "1", hidden_owner: "0", can_take_back_ownership: "0", selfdestruct: "0" }), "amber");
  assert.equal(sev({ owner_change_balance: "1", hidden_owner: "1" }), "red");
  assert.equal(sev({ owner_change_balance: "1", can_take_back_ownership: "1" }), "red");
  assert.equal(sev({ owner_change_balance: "1", selfdestruct: "1" }), "red");
  assert.equal(sev({ is_mintable: "1", owner_change_balance: "1" }), "amber");
});

test("honeypot cross-check: Honeypot.is flags even when GoPlus says clean", async () => {
  const h = harness();
  const urls = mockUpstream(h, { honeypot: () => ({
    token: { name: "Example", symbol: "EX", totalHolders: 10 },
    simulationSuccess: true, honeypotResult: { isHoneypot: true, honeypotReason: "HONEYPOT DETECTED" },
    simulationResult: { buyTax: 0, sellTax: 0 },
    contractCode: { openSource: true, isProxy: false },
  }) });
  const r = await runScan(h.env, { chain: "bnb", address: ADDR, ip: "1.2.3.4" });
  assert.ok(urls.some((u) => u.includes("api.honeypot.is"))); // always queried on EVM
  assert.equal(r.level, "red");
  const hp = r.checks.find((c) => c.id === "honeypot");
  assert.equal(hp.severity, "red");
  assert.match(hp.detail, /Sources disagree/);
  assert.ok(r.sources.includes("GoPlus") && r.sources.includes("Honeypot.is"));
  // Failed simulation alone never creates a flag.
  const checks = buildChecks("bnb", { is_honeypot: "0" }, { pair: null }, { is_honeypot: null });
  assert.equal(checks.find((c) => c.id === "honeypot").status, "pass");
});

test("low-data guard: grey with many unknowns is labelled, not cached", async () => {
  const h = harness();
  // GoPlus answers with a near-empty entry (rate-limit shape), others down.
  mockUpstream(h, {
    goplus: () => ({ code: 1, result: { [ADDR]: { token_name: "Thin", token_symbol: "THIN" } } }),
    dex: () => { throw new Error("down"); },
    honeypot: () => { throw new Error("down"); },
  });
  const r = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.lowData, true);
  assert.ok(r.unknownCount >= 4);
  assert.match(r.summary, /Not enough data|Low data/);
  assert.equal(h.env.DB.raw.prepare("SELECT COUNT(*) AS n FROM scan_cache").get().n, 0);
  const text = formatScan({ ...r, level: "grey" }, "https://x.dev");
  assert.match(text, /Not enough data — treat as unknown, not clean/);
});

test("liquidity: depth unreported but LP known unlocked is amber, not unknown", () => {
  // BALD regression (21 Dec 2026): pair depth unreported, LP ~100% held by
  // one unlocked holder — that known flag must not drop to unknown/grey.
  const pair = { pair: { liquidity: { usd: null }, pairCreatedAt: Date.now() - 900 * 86400000 } };
  const unlocked = buildChecks("base", { lp_holders: [{ percent: "0.999", is_locked: "0" }] }, pair);
  const liq = unlocked.find((c) => c.id === "liquidity");
  assert.equal(liq.status, "fail");
  assert.equal(liq.severity, "amber");
  assert.match(liq.detail, /depth not reported.*no LP shown as locked/);
  // Locked LP with unknown depth stays unknown; no LP data stays unknown.
  const locked = buildChecks("base", { lp_holders: [{ percent: "0.9", is_locked: "1" }] }, pair);
  assert.equal(locked.find((c) => c.id === "liquidity").status, "unknown");
  const noLp = buildChecks("base", {}, pair);
  assert.equal(noLp.find((c) => c.id === "liquidity").status, "unknown");
});

test("honeypot detail does not credit GoPlus when GoPlus refused", async () => {
  const h = harness();
  mockUpstream(h, {
    goplus: () => { throw new Error("403"); },
    honeypot: () => ({
      token: { name: "Example", symbol: "EX", totalHolders: 10 },
      simulationSuccess: true, honeypotResult: { isHoneypot: true },
      simulationResult: { buyTax: 0, sellTax: 0 },
      contractCode: { openSource: true, isProxy: false },
    }),
  });
  const r = await runScan(h.env, { chain: "ethereum", address: ADDR, ip: "1.2.3.4" });
  assert.equal(r.level, "red");
  assert.deepEqual(r.sources, ["Honeypot.is", "DexScreener"]);
  assert.match(r.checks.find((c) => c.id === "honeypot").detail, /^Honeypot\.is sell simulation flags/);
});
