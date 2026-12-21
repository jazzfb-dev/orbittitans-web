// Token risk-flag scanner core: GoPlus token_security + DexScreener pairs.
// Education only. This surfaces risk flags; it never calls a token "safe",
// never links anywhere to trade, and treats missing data as unknown, not good.
//
// SSRF note: upstream hosts are constants below. The only user input that
// reaches a URL is a strictly validated address, encodeURIComponent'd.
import { activeTier, TIERS } from "../bot/core.js";
import { DISCLAIMER, rateLimit, safeFirst, safeRun } from "./layout.js";

export const CHAINS = {
  ethereum: { id: 1, label: "Ethereum", evm: true, dex: "ethereum", gecko: "eth" },
  bnb: { id: 56, label: "BNB Chain", evm: true, dex: "bsc", gecko: "bsc" },
  base: { id: 8453, label: "Base", evm: true, dex: "base", gecko: "base" },
  ton: { id: null, label: "TON", evm: false, dex: null },
};
const ALIASES = { eth: "ethereum", ethereum: "ethereum", bsc: "bnb", bnb: "bnb", binance: "bnb", base: "base", ton: "ton" };

export const FREE_SCANS_PER_DAY = 3;
const CACHE_SECS = 3600;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 512 * 1024;

export class ScanError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code; // invalid | rate_limited | upstream
    this.status = status;
  }
}

export function normalizeChain(chain) {
  return ALIASES[String(chain || "").trim().toLowerCase()] || null;
}

const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
// TON friendly form: 48-char base64url (EQ…/UQ… bounceable or not, kQ…/0Q… testnet).
const TON_FRIENDLY_RE = /^[EUk0][A-Za-z0-9_-]{47}$/;
// TON raw form: workchain:64 hex chars (0 = basechain, -1 = masterchain).
const TON_RAW_RE = /^(?:-1|0):[0-9a-fA-F]{64}$/;

// Returns { chain, address } with the address normalised for cache/lookup
// (EVM lowercased, TON raw hex lowercased, TON friendly kept as-is because
// base64url is case-sensitive), or null when invalid.
export function validateAddress(chain, address) {
  const key = normalizeChain(chain);
  if (!key || typeof address !== "string") return null;
  const addr = address.trim();
  if (CHAINS[key].evm) return EVM_RE.test(addr) ? { chain: key, address: addr.toLowerCase() } : null;
  if (TON_FRIENDLY_RE.test(addr)) return { chain: key, address: addr };
  if (TON_RAW_RE.test(addr)) return { chain: key, address: addr.toLowerCase() };
  return null;
}

// Best-guess chain from address shape alone (bot /scan with no chain given).
export function detectChain(address) {
  const addr = String(address || "").trim();
  if (EVM_RE.test(addr)) return "ethereum";
  if (TON_FRIENDLY_RE.test(addr) || TON_RAW_RE.test(addr)) return "ton";
  return null;
}

/* ---------- defensive field parsing (GoPlus shapes vary by chain) ---------- */

// GoPlus flags arrive as "1"/"0" strings, sometimes booleans/numbers, and on
// some chains as { status: "1", ... }. Anything else is unknown (null).
function flag(v) {
  if (v && typeof v === "object") v = v.status;
  if (v === "1" || v === 1 || v === true) return true;
  if (v === "0" || v === 0 || v === false) return false;
  return null;
}
const firstFlag = (obj, keys) => {
  for (const k of keys) if (obj && k in obj) { const f = flag(obj[k]); if (f !== null) return f; }
  return null;
};
function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
// GoPlus taxes/percents are fractions (0.05 = 5%); tolerate a plain percent
// (>1, e.g. 5 = 5%) from chains that report it that way.
const pct = (v) => { const n = num(v); return n === null || n < 0 ? null : n > 1 ? n : n * 100; };
const cleanText = (v, max = 64) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) || null : null;
const fmtPct = (n) => `${n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, "")}%`;
const fmtUsd = (n) => "$" + Math.round(n).toLocaleString("en-US");

async function fetchJson(url) {
  const res = await fetch(url, {
    // Some public APIs 403 the default Worker fetch; identify ourselves.
    headers: { accept: "application/json", "user-agent": "OrbitTitansScanner/1.0 (+https://orbittitans-web.jazzfb645.workers.dev/scanner)" },
    redirect: "follow", // hosts are constants; only the validated address varies
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`upstream ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY_BYTES) throw new Error("upstream body too large");
  return JSON.parse(text);
}

async function fetchGoPlus(chain, address) {
  const url = chain === "ton"
    ? `https://api.gopluslabs.io/api/v1/ton/token_security?contract_addresses=${encodeURIComponent(address)}`
    : `https://api.gopluslabs.io/api/v1/token_security/${CHAINS[chain].id}?contract_addresses=${encodeURIComponent(address)}`;
  const data = await fetchJson(url);
  const result = data && typeof data === "object" ? data.result : null;
  if (!result || typeof result !== "object") return null;
  // Keyed by address; casing varies (EVM lower, TON as sent). Accept a lone entry too.
  const entry = result[address] || result[address.toLowerCase()] ||
    (Object.keys(result).length === 1 ? Object.values(result)[0] : null);
  if (entry && typeof entry === "object") return entry;
  // code 1 = ok, 2 = partial data. Anything else (e.g. their rate limit)
  // with no entry is an upstream failure, not "token unknown".
  if (data.code !== undefined && ![1, 2, "1", "2"].includes(data.code))
    throw new Error(`goplus code ${data.code}`);
  return null;
}

// Best (deepest) DexScreener pair for this token on this chain, or
// { pair: null } when the API answered but found nothing. Throws on outage.
async function fetchDexPair(chain, address) {
  const data = await fetchJson(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(address)}`);
  const pairs = Array.isArray(data?.pairs) ? data.pairs : [];
  const mine = pairs.filter((p) =>
    p && p.chainId === CHAINS[chain].dex &&
    [p.baseToken?.address, p.quoteToken?.address].some(
      (a) => typeof a === "string" && a.toLowerCase() === address));
  mine.sort((a, b) => (num(b.liquidity?.usd) || 0) - (num(a.liquidity?.usd) || 0));
  return { pair: mine[0] || null };
}

// Fallbacks: GoPlus/DexScreener sometimes refuse Worker egress. honeypot.is
// (simulation) and GeckoTerminal (pools) are free, keyless second sources.
async function fetchHoneypotIs(chain, address) {
  const data = await fetchJson(
    `https://api.honeypot.is/v2/IsHoneypot?address=${encodeURIComponent(address)}&chainID=${CHAINS[chain].id}`);
  if (!data || typeof data !== "object" || !data.token) return null;
  const sim = data.simulationResult || {};
  // Taxes here are plain percents; buildChecks pct() tolerates >1 as percent
  // and <=1 as fraction, so convert small percents to fractions first.
  const tax = (v) => (typeof v === "number" && Number.isFinite(v) ? (v > 1 ? v : v / 100) : null);
  return {
    token_name: data.token.name, token_symbol: data.token.symbol,
    holder_count: data.token.totalHolders,
    is_honeypot: data.honeypotResult?.isHoneypot === true ? "1" : data.simulationSuccess ? "0" : null,
    buy_tax: tax(sim.buyTax), sell_tax: tax(sim.sellTax),
    is_open_source: data.contractCode?.openSource === true ? "1" : data.contractCode?.openSource === false ? "0" : null,
    is_proxy: data.contractCode?.isProxy === true ? "1" : data.contractCode?.isProxy === false ? "0" : null,
  };
}

async function fetchGeckoPair(chain, address) {
  const data = await fetchJson(
    `https://api.geckoterminal.com/api/v2/networks/${CHAINS[chain].gecko}/tokens/${encodeURIComponent(address)}/pools?page=1`);
  const pools = Array.isArray(data?.data) ? data.data : [];
  const best = pools.map((p) => p?.attributes).filter(Boolean)
    .sort((a, b) => (num(b.reserve_in_usd) || 0) - (num(a.reserve_in_usd) || 0))[0];
  if (!best) return { pair: null };
  const created = Date.parse(best.pool_created_at || "");
  return { pair: {
    liquidity: { usd: num(best.reserve_in_usd) },
    pairCreatedAt: Number.isFinite(created) ? created : null,
    baseToken: null, quoteToken: null,
  } };
}

/* ---------- normalisation to checks ---------- */

const check = (id, label, status, detail, severity = null) => ({ id, label, status, detail, severity });
const unknown = (id, label, detail = "No data returned for this check.") => check(id, label, "unknown", detail);

function taxCheck(id, label, raw) {
  const p = pct(raw);
  if (p === null) return unknown(id, label, "Tax not reported — treat as unknown, not zero.");
  if (p > 20) return check(id, label, "fail", `${fmtPct(p)} — very high.`, "red");
  if (p > 5) return check(id, label, "fail", `${fmtPct(p)} — high.`, "amber");
  return check(id, label, "pass", fmtPct(p));
}

export function buildChecks(chain, g, dex, hp = null) {
  // g: GoPlus entry or null. dex: { pair } | null (null = not fetched/failed).
  // hp: Honeypot.is entry or null — always cross-checked on EVM, because
  // GoPlus alone missed confirmed honeypots in the 20 Dec 2026 trust check.
  const checks = [];
  const evm = CHAINS[chain].evm;

  // Honeypot / cannot sell / cannot buy. Either source flagging = red;
  // a failed/absent simulation is unknown, never a flag on its own.
  const honeypot = firstFlag(g, ["is_honeypot", "honeypot"]);
  const hpHoneypot = firstFlag(hp, ["is_honeypot"]);
  const cannotSell = firstFlag(g, ["cannot_sell_all"]);
  const cannotBuy = firstFlag(g, ["cannot_buy"]);
  if (honeypot === true || hpHoneypot === true || cannotSell === true) {
    const detail = honeypot === true && hpHoneypot === true
      ? "Flagged as a honeypot by GoPlus and by Honeypot.is sell simulation: selling may be blocked."
      : hpHoneypot === true && honeypot === false
        ? "Honeypot.is sell simulation flags this as a honeypot (GoPlus does not): selling may be blocked. Sources disagree — treat as serious."
        : hpHoneypot === true
          ? "Honeypot.is sell simulation flags this as a honeypot: selling may be blocked."
          : honeypot === true
            ? "Flagged as a honeypot: selling may be blocked."
            : "Selling the full balance may be blocked.";
    checks.push(check("honeypot", "Honeypot / sell block", "fail", detail, "red"));
  } else if (cannotBuy === true)
    checks.push(check("honeypot", "Honeypot / sell block", "fail", "Buying may be blocked or restricted.", "amber"));
  else if (honeypot === false || hpHoneypot === false)
    checks.push(check("honeypot", "Honeypot / sell block", "pass",
      hpHoneypot === false && honeypot !== false
        ? "No honeypot flag reported; Honeypot.is sell simulation passed."
        : "No honeypot flag reported."));
  else checks.push(unknown("honeypot", "Honeypot / sell block"));

  checks.push(taxCheck("buy_tax", "Buy tax", g?.buy_tax ?? hp?.buy_tax));
  checks.push(taxCheck("sell_tax", "Sell tax", g?.sell_tax ?? hp?.sell_tax));

  // Tax changeable after launch
  const taxMutable = [firstFlag(g, ["slippage_modifiable"]), firstFlag(g, ["personal_slippage_modifiable"])];
  if (taxMutable.includes(true))
    checks.push(check("tax_changeable", "Tax can be changed", "fail", "The owner can change the tax/slippage settings.", "amber"));
  else if (taxMutable.every((f) => f === false))
    checks.push(check("tax_changeable", "Tax can be changed", "pass", "Tax settings reported as not changeable."));
  else checks.push(unknown("tax_changeable", "Tax can be changed"));

  // Owner powers: mint / pause / blacklist / balance edits / self-destruct…
  const powers = [
    ["can mint new supply", firstFlag(g, ["is_mintable", "mintable", "owner_can_mint"])],
    ["can pause transfers", firstFlag(g, ["transfer_pausable", "is_pausable", "pausable"])],
    ["has a blacklist function", firstFlag(g, ["is_blacklisted", "has_blacklist", "blacklist"])],
    ["can edit holder balances", firstFlag(g, ["owner_change_balance", "balance_mutable"])],
    ["can self-destruct", firstFlag(g, ["selfdestruct", "self_destruct"])],
    ["has a hidden owner", firstFlag(g, ["hidden_owner"])],
    ["can take back ownership", firstFlag(g, ["can_take_back_ownership"])],
  ];
  const present = powers.filter(([, f]) => f === true).map(([label]) => label);
  // "Can edit holder balances" alone is amber: legitimate issuers/governance
  // tokens carry that admin function (false-red on USDT/LDO in the trust
  // check). Red needs a hard flag alongside it — hidden owner, take-back
  // ownership or self-destruct.
  const severe = present.some((l) => /self-destruct|hidden|take back/.test(l));
  if (present.length)
    checks.push(check("owner_powers", "Owner powers", "fail", `Owner ${present.join("; owner ")}.`, severe ? "red" : "amber"));
  else if (powers.every(([, f]) => f === false))
    checks.push(check("owner_powers", "Owner powers", "pass", "No mint/pause/blacklist powers reported."));
  else if (powers.some(([, f]) => f === false))
    checks.push(unknown("owner_powers", "Owner powers", "Some powers checked clean; others not reported."));
  else checks.push(unknown("owner_powers", "Owner powers"));

  // Ownership renounced / timelock-ish
  const ownerRaw = g?.owner_address ?? g?.admin_address ?? g?.owner ?? null;
  const owner = typeof ownerRaw === "string" ? ownerRaw.trim() : null;
  const zeroish = owner !== null && (/^0x0{40}$/i.test(owner) || /^0x0{36}dead$/i.test(owner));
  if (firstFlag(g, ["hidden_owner"]) === true || firstFlag(g, ["can_take_back_ownership"]) === true)
    checks.push(check("ownership", "Ownership", "fail", "Ownership looks renounced on paper but can be hidden or reclaimed.", "red"));
  else if (zeroish || (g && ("admin_address" in g || "owner_address" in g) && ownerRaw === null && !evm))
    checks.push(check("ownership", "Ownership", "pass", "Ownership/admin reported as renounced (no owner address)."));
  else if (owner)
    checks.push(check("ownership", "Ownership", "fail",
      "Ownership not renounced. No timelock signal found — one address may act instantly.", "amber"));
  else checks.push(unknown("ownership", "Ownership", "Owner address not reported; renounced/timelock status unknown."));

  // Liquidity amount + locked hint + pair age (EVM via DexScreener)
  if (!evm) {
    checks.push(unknown("liquidity", "Liquidity", "Liquidity depth/lock not checked for TON here — verify on a TON DEX before trusting it."));
    checks.push(unknown("pair_age", "Pair age", "Pair age not checked for TON here."));
  } else if (!dex) {
    checks.push(unknown("liquidity", "Liquidity", "DexScreener did not answer — liquidity unknown."));
    checks.push(unknown("pair_age", "Pair age", "DexScreener did not answer — pair age unknown."));
  } else if (!dex.pair) {
    checks.push(check("liquidity", "Liquidity", "fail", "No trading pair found on DexScreener for this chain.", "amber"));
    checks.push(unknown("pair_age", "Pair age", "No pair found, so no pair age."));
  } else {
    const usd = num(dex.pair.liquidity?.usd);
    const lp = Array.isArray(g?.lp_holders) ? g.lp_holders : null;
    let lockedPct = null;
    if (lp && lp.length) {
      const locked = lp.filter((h) => flag(h?.is_locked) === true)
        .reduce((sum, h) => sum + (pct(h?.percent) || 0), 0);
      lockedPct = Math.min(100, locked);
    }
    const lockText = lockedPct === null ? "lock status unknown"
      : lockedPct > 0 ? `about ${fmtPct(lockedPct)} of LP shown as locked`
      : "no LP shown as locked";
    // Depth unknown but LP known unlocked is still a flag, not unknown:
    // dropping it let BALD (LP ~100% one unlocked holder, depth unreported)
    // read grey in the 21 Dec 2026 regression re-run.
    if (usd === null && lockedPct === 0)
      checks.push(check("liquidity", "Liquidity", "fail", `Pair found but depth not reported, and ${lockText} — it could be pulled.`, "amber"));
    else if (usd === null) checks.push(unknown("liquidity", "Liquidity", `Pair found but depth not reported; ${lockText}.`));
    else if (usd < 10000) checks.push(check("liquidity", "Liquidity", "fail", `${fmtUsd(usd)} — very thin; ${lockText}.`, "amber"));
    else if (usd < 50000) checks.push(check("liquidity", "Liquidity", "fail", `${fmtUsd(usd)} — thin; ${lockText}.`, "amber"));
    else if (lockedPct === 0) checks.push(check("liquidity", "Liquidity", "fail", `${fmtUsd(usd)}, but ${lockText} — it could be pulled.`, "amber"));
    else checks.push(check("liquidity", "Liquidity", "pass", `${fmtUsd(usd)}; ${lockText}.`));

    const created = num(dex.pair.pairCreatedAt);
    if (!created) checks.push(unknown("pair_age", "Pair age", "Pair creation time not reported."));
    else {
      const days = Math.max(0, (Date.now() - created) / 86400000);
      const age = days < 1 ? "under a day old" : `${Math.floor(days)} day${Math.floor(days) === 1 ? "" : "s"} old`;
      if (days < 7) checks.push(check("pair_age", "Pair age", "fail", `Pair is ${age} — very new, little track record.`, "amber"));
      else checks.push(check("pair_age", "Pair age", "pass", `Pair is ${age}.`));
    }
  }

  // Holder concentration. Burn/dead and locked holders are excluded (they
  // cannot dump; counting them false-redded CAKE at 94% burned). Red needs
  // wallet (non-contract) concentration: custody, lending, staking and
  // vote-escrow contracts legitimately hold most of cbBTC/cbETH/AERO, so
  // contract-heavy concentration is amber with both figures shown, not red.
  // Unknown is_contract counts as a wallet — the conservative reading.
  const holders = Array.isArray(g?.holders) ? g.holders : null;
  const holderCount = num(g?.holder_count ?? hp?.holder_count);
  if (holders && holders.length) {
    const isBurn = (h) => {
      const a = typeof h?.address === "string" ? h.address.trim() : "";
      const tag = typeof h?.tag === "string" ? h.tag : "";
      return /^0x0{40}$/i.test(a) || /^0x0{36}dead$/i.test(a) || /\b(burn|dead|null address)\b/i.test(tag);
    };
    const excluded = holders.filter((h) => isBurn(h) || flag(h?.is_locked) === true);
    const excludedPct = Math.min(100, excluded.reduce((s, h) => s + (pct(h?.percent) || 0), 0));
    const counted = holders.filter((h) => !isBurn(h) && flag(h?.is_locked) !== true).slice(0, 10);
    const top10 = Math.min(100, counted.reduce((s, h) => s + (pct(h?.percent) || 0), 0));
    const walletTop10 = Math.min(100, counted
      .filter((h) => flag(h?.is_contract) !== true)
      .reduce((s, h) => s + (pct(h?.percent) || 0), 0));
    const extra = holderCount !== null ? ` ${Math.round(holderCount).toLocaleString("en-US")} holders reported.` : "";
    const exclText = excludedPct > 0 ? ` Burn/locked holders (${fmtPct(excludedPct)}) excluded.` : "";
    if (walletTop10 > 80)
      checks.push(check("holders_top10", "Top-10 holders", "fail",
        `Top 10 wallets hold about ${fmtPct(walletTop10)} of supply — a few wallets could dump.${exclText}${extra}`, "red"));
    else if (top10 > 50)
      checks.push(check("holders_top10", "Top-10 holders", "fail",
        `Top 10 hold about ${fmtPct(top10)} of supply, but only about ${fmtPct(walletTop10)} sits in plain wallets — the rest is contracts (custody/lending/staking/locks can explain this; verify which).${exclText}${extra}`, "amber"));
    else checks.push(check("holders_top10", "Top-10 holders", "pass",
      `Top 10 hold about ${fmtPct(top10)} of supply (about ${fmtPct(walletTop10)} in plain wallets).${exclText}${extra}`));
  } else checks.push(unknown("holders_top10", "Top-10 holders"));

  // Verified / open source
  const open = firstFlag(g, ["is_open_source", "open_source", "is_verified", "verified"]) ?? firstFlag(hp, ["is_open_source"]);
  if (open === true) checks.push(check("open_source", "Contract verified", "pass", "Source code reported as verified/open."));
  else if (open === false) checks.push(check("open_source", "Contract verified", "fail", "Source code not verified — behaviour cannot be inspected.", "amber"));
  else checks.push(unknown("open_source", "Contract verified"));

  // Proxy / upgradeable
  const proxy = firstFlag(g, ["is_proxy", "proxy", "upgradeable"]) ?? firstFlag(hp, ["is_proxy"]);
  if (proxy === true) checks.push(check("proxy", "Proxy / upgradeable", "fail", "Upgradeable proxy — the rules can be changed later.", "amber"));
  else if (proxy === false) checks.push(check("proxy", "Proxy / upgradeable", "pass", "Not reported as a proxy."));
  else checks.push(unknown("proxy", "Proxy / upgradeable"));

  return checks;
}

// Overall flag level. Deliberately never "green/safe": grey is the best case.
export function overallLevel(checks) {
  if (checks.some((c) => c.status === "fail" && c.severity === "red")) return "red";
  if (checks.some((c) => c.status === "fail")) return "amber";
  return "grey";
}
// Low-data guard: when upstreams rate-limit/refuse, many checks come back
// unknown. That must never read as clean — grey becomes "not enough data".
export const LOW_DATA_UNKNOWN = 4;
export const unknownCount = (checks) => checks.filter((c) => c.status === "unknown").length;
export const isLowData = (checks) => unknownCount(checks) >= LOW_DATA_UNKNOWN;

export function summaryFor(level, checks) {
  const unknown = unknownCount(checks);
  const lowDataNote = isLowData(checks)
    ? ` Low data: ${unknown} of ${checks.length} checks came back unknown — unknown is not clean.`
    : "";
  if (level === "red") return "Serious risk flags found. Read every flag before doing anything." + lowDataNote;
  if (level === "amber") return "Risk flags found. Read every flag before doing anything." + lowDataNote;
  if (isLowData(checks))
    return `Not enough data to judge — ${unknown} of ${checks.length} checks came back unknown (sources may be rate-limiting). Unknown is not reassuring; try again later.`;
  return "No major flags found in the checks we could run. That is not a safety guarantee — flags can be missed and rules can change.";
}

/* ---------- runScan ---------- */

async function isProPlus(env, userId) {
  if (!userId) return false;
  const row = await safeFirst(env, "SELECT tier, sub_until, bonus_days FROM users WHERE id = ?", Number(userId));
  const tier = activeTier(row);
  return !!tier && TIERS[tier].rank >= TIERS.pro.rank;
}

export async function runScan(env, { chain, address, userId = null, ip = null } = {}) {
  const valid = validateAddress(chain, address);
  if (!valid) throw new ScanError("invalid", 400, "That address does not look valid for the selected chain.");
  const { chain: key, address: addr } = valid;
  const nowSecs = Math.floor(Date.now() / 1000);

  // Cache first: a fresh cached result costs no upstream call and does not
  // burn the free daily allowance. Degrades silently before migration 0008.
  const cachedRow = await safeFirst(
    env, "SELECT result_json, created_at FROM scan_cache WHERE chain = ? AND address = ?", key, addr);
  if (cachedRow && nowSecs - Number(cachedRow.created_at || 0) < CACHE_SECS) {
    try {
      const cached = JSON.parse(cachedRow.result_json);
      if (cached && Array.isArray(cached.checks) && ["red", "amber", "grey"].includes(cached.level))
        return { ...cached, cached: true };
    } catch { /* corrupt cache row: fall through and rescan */ }
  }

  // Free limit: 3/day per IP (web) and per Telegram user (bot). Pro+ unlimited.
  if (!(await isProPlus(env, userId))) {
    if (ip && !(await rateLimit(env, `scan:ip:${ip}`, FREE_SCANS_PER_DAY, 86400)))
      throw new ScanError("rate_limited", 429, `Free limit reached (${FREE_SCANS_PER_DAY} scans a day). Pro members scan without the daily cap in the bot.`);
    if (userId && !(await rateLimit(env, `scan:user:${userId}`, FREE_SCANS_PER_DAY, 86400)))
      throw new ScanError("rate_limited", 429, `Free limit reached (${FREE_SCANS_PER_DAY} scans a day). Pro members scan without the daily cap.`);
  }

  const [goplus, dex, hp] = await Promise.all([
    fetchGoPlus(key, addr).then((g) => ({ g }), (err) => ({ err })),
    CHAINS[key].evm
      ? fetchDexPair(key, addr).then((d) => ({ d }), (err) => ({ err }))
      : Promise.resolve({ d: null }),
    // Honeypot.is simulation always runs on EVM (not just as a fallback):
    // GoPlus alone said "not a honeypot" for confirmed honeypots.
    CHAINS[key].evm ? fetchHoneypotIs(key, addr).catch(() => null) : Promise.resolve(null),
  ]);
  let g = goplus.g || null;
  let dexResult = dex.err ? null : dex.d;
  const sources = [];
  if (g) sources.push("GoPlus");
  if (hp) sources.push("Honeypot.is");
  if (CHAINS[key].evm && dexResult?.pair) sources.push("DexScreener");
  if (!g && hp) g = hp; // name/tax/open-source fallback when GoPlus refuses
  if (CHAINS[key].evm && !dexResult?.pair) {
    const gt = await fetchGeckoPair(key, addr).catch(() => null);
    if (gt?.pair) { dexResult = gt; sources.push("GeckoTerminal"); }
  }
  if (!g && !dexResult?.pair && goplus.err && dex.err)
    throw new ScanError("upstream", 502, "The data sources did not answer. Try again in a minute.");
  const pair = dexResult?.pair || null;

  // Pass GoPlus and Honeypot.is separately (g may be the hp fallback for
  // name/cache) so source attribution in check details stays honest.
  const checks = buildChecks(key, goplus.g || null, dexResult, hp);
  const level = overallLevel(checks);
  const lowData = isLowData(checks);
  const dexToken = pair && [pair.baseToken, pair.quoteToken]
    .find((t) => typeof t?.address === "string" && t.address.toLowerCase() === addr);
  const result = {
    chain: key,
    chainLabel: CHAINS[key].label,
    address: addr,
    token: {
      name: cleanText(g?.token_name) || cleanText(dexToken?.name) || null,
      symbol: cleanText(g?.token_symbol, 24) || cleanText(dexToken?.symbol, 24) || null,
    },
    level,
    lowData,
    unknownCount: unknownCount(checks),
    summary: summaryFor(level, checks),
    checks,
    sources,
    cached: false,
    scannedAt: new Date().toISOString(),
    disclaimer: DISCLAIMER,
  };

  // Only cache when a source actually answered with an entry and the result
  // is not low-data; an outage/rate-limit grey must be retryable straight
  // away, not served from cache for an hour.
  if (g && !lowData) {
    await safeRun(env,
      "INSERT INTO scan_cache (chain, address, result_json, created_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(chain, address) DO UPDATE SET result_json = excluded.result_json, created_at = excluded.created_at",
      key, addr, JSON.stringify(result), nowSecs);
  }
  return result;
}
