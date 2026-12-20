// Project Watch pure logic: the 12-check framework, the rating rule and
// suggestion validation. No I/O, no DB, no rendering — unit-tested directly.
//
// LEGAL GATE: this is infrastructure only. Nothing here rates a real project
// for the public; src/web/watch.js keeps every real report hidden until
// env.WATCH_LIVE === "1" (post legal review). A rating describes observed
// risk checks only — it is never a recommendation, and lower risk never
// means safe.

// The 12 checks. `hard: true` checks are hard fails: a project that fails
// one (or cannot be shown to pass one) can never rate above red, however
// well it does elsewhere. Ids are stable — they are stored in watch_checks.
export const CHECKS = [
  { id: 1, key: "contract-verified", title: "Contract verified", hard: false,
    what: "Source code is published and verified on a block explorer, so anyone can read what the contract actually does." },
  { id: 2, key: "honeypot-tax", title: "No honeypot or hidden tax", hard: true,
    what: "Holders can actually sell, and any buy/sell tax is disclosed, modest and cannot be changed in secret." },
  { id: 3, key: "owner-powers", title: "Owner powers limited", hard: true,
    what: "The owner cannot mint at will, freeze or blacklist wallets, pause trading, or upgrade the contract without a timelock or multisig." },
  { id: 4, key: "liquidity-locked", title: "Liquidity locked or burned", hard: true,
    what: "Trading liquidity is locked for a stated period or burned, so it cannot simply be pulled out from under holders." },
  { id: 5, key: "holder-spread", title: "Holder spread", hard: false,
    what: "Supply is not concentrated in a handful of wallets that could dump on everyone else at once." },
  { id: 6, key: "audit", title: "Independent audit", hard: false,
    what: "A named, independent auditor has reviewed the code and the report is public, with serious findings fixed." },
  { id: 7, key: "team", title: "Team is accountable", hard: false,
    what: "The team is identifiable or has a long, checkable track record, and past projects did not end in abandonment." },
  { id: 8, key: "vesting", title: "Vesting and unlocks are sane", hard: false,
    what: "Team and insider allocations vest over time on a published schedule, with no huge cliff unlock hanging over holders." },
  { id: 9, key: "real-activity", title: "Real activity", hard: false,
    what: "There is a working product and genuine usage, not just wash trading, bots and a roadmap." },
  { id: 10, key: "community-health", title: "Community health", hard: false,
    what: "The community discusses the product honestly; criticism is answered, not deleted, and hype is not manufactured." },
  { id: 11, key: "scam-lists", title: "Not on scam lists", hard: true,
    what: "The project, its contracts and its team do not appear on known scam, rug or impersonation lists." },
  { id: 12, key: "nft-extras", title: "NFT extras (where relevant)", hard: false,
    what: "For NFT projects: metadata is frozen or on decentralised storage, royalties are as stated, and mint funds are accounted for. For non-NFT projects this is marked unknown and counts as a miss, so token projects are rated on the same 12." },
];

export const HARD_CHECK_IDS = CHECKS.filter((c) => c.hard).map((c) => c.id); // [2, 3, 4, 11]
export const CHECK_BY_ID = new Map(CHECKS.map((c) => [c.id, c]));

const STATUSES = new Set(["pass", "fail", "unknown"]);
// Worst status wins when a check is reported twice: fail > unknown > pass.
// A desk must never be able to average away a known failure.
const RANK = { pass: 0, unknown: 1, fail: 2 };

// Accepts: [{ check_id|id, status }, ...], { 1: "pass", ... } or
// ["pass", "fail", ...] in CHECKS order. Anything unrecognised, missing or
// malformed is "unknown" — never silently a pass.
export function normaliseChecks(checks) {
  const byId = new Map(CHECKS.map((c) => [c.id, null])); // null = not reported yet
  const put = (id, status) => {
    const n = Number(id);
    if (!byId.has(n)) return;
    const s = STATUSES.has(status) ? status : "unknown";
    if (byId.get(n) === null || RANK[s] > RANK[byId.get(n)]) byId.set(n, s);
  };
  if (Array.isArray(checks)) {
    checks.forEach((entry, i) => {
      if (typeof entry === "string") put(CHECKS[i]?.id, entry);
      else if (entry && typeof entry === "object") put(entry.check_id ?? entry.id, entry.status);
    });
  } else if (checks && typeof checks === "object") {
    for (const [id, status] of Object.entries(checks)) {
      put(id, typeof status === "string" ? status : status?.status);
    }
  }
  for (const [id, status] of byId) if (status === null) byId.set(id, "unknown");
  return byId;
}

// Rating rule (from the plan):
//   green — every hard check passes AND at least 9 of 12 pass
//   amber — every hard check passes, but 2–4 checks are missed
//           (in practice the 8/12 case: 9+ is green, 7 or fewer is red)
//   red   — any hard check fails, OR 5+ checks are missed
// "Unknown" counts as a miss but is flagged separately from a known fail.
// A hard check that is unknown has not been shown to pass, so it also caps
// the rating at red — we do not give the benefit of the doubt on hard fails.
export function rateProject(checks) {
  const byId = normaliseChecks(checks);
  let passes = 0, fails = 0;
  const hardFails = [], hardUnknowns = [], unknownIds = [], failedIds = [];
  for (const check of CHECKS) {
    const status = byId.get(check.id);
    if (status === "pass") passes++;
    else if (status === "fail") { fails++; failedIds.push(check.id); if (check.hard) hardFails.push(check.id); }
    else { unknownIds.push(check.id); if (check.hard) hardUnknowns.push(check.id); }
  }
  const unknowns = unknownIds.length;
  const misses = fails + unknowns; // unknown counts as a miss
  const hardPass = hardFails.length === 0 && hardUnknowns.length === 0;

  let rating;
  if (!hardPass || misses >= 5) rating = "red";
  else if (passes >= 9) rating = "green";
  else rating = "amber"; // hard checks pass, 2–4 missed (8/12)

  const reasons = [];
  if (hardFails.length) reasons.push(`hard fail on check${hardFails.length > 1 ? "s" : ""} ${hardFails.join(", ")}`);
  if (hardUnknowns.length) reasons.push(`hard check${hardUnknowns.length > 1 ? "s" : ""} ${hardUnknowns.join(", ")} not shown to pass`);
  if (misses >= 5) reasons.push(`${misses} of 12 checks missed`);
  if (!reasons.length && rating === "green") reasons.push(`all hard checks pass and ${passes} of 12 pass`);
  if (!reasons.length && rating === "amber") reasons.push(`hard checks pass but ${misses} of 12 missed`);

  return {
    rating, passes, fails, unknowns, misses, total: CHECKS.length,
    hardFails, hardUnknowns, failedIds, unknownIds, reasons,
  };
}

/* ---------------- suggestion validation ---------------- */

export const SUGGEST_LIMITS = { name: 80, chain: 40, address: 128, link: 500, why: 500 };

// Only http/https URLs with a real host and no embedded credentials.
// Rejects javascript:, data:, protocol-relative //host, and user:pass@host
// tricks. Returns the normalised URL string, or null.
export function safeHttpUrl(value) {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!s || s.length > 500 || /\s/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (!u.hostname || (!u.hostname.includes(".") && u.hostname !== "localhost")) return null;
  return u.href;
}

// Wallet-secret detection. Suggestions must never carry a seed phrase or a
// private key: we refuse to store one at all. Heuristic, deliberately
// strict — a false positive just asks the sender to reword, a false
// negative stores someone's keys. Error messages never echo the input.
export function looksLikeSecret(text) {
  if (typeof text !== "string" || !text) return false;
  const s = text.toLowerCase();
  if (/\b(seed phrase|recovery phrase|mnemonic|private key|secret key)\b/.test(s)) return true;
  if (/\b(xprv|yprv|zprv)[a-z0-9]{20,}\b/.test(s)) return true; // extended private key
  // 12+ consecutive short lowercase words = seed-phrase shape
  // (BIP39 words are 3–8 letters). Separators like commas/hyphens/newlines
  // do not break the run — a comma-separated seed is still a seed.
  const tokens = s.replace(/[-_/,;|]+/g, " ").split(/\s+/);
  let run = 0;
  for (const tok of tokens) {
    const word = tok.replace(/^[^a-z]+|[^a-z]+$/g, "");
    run = /^[a-z]{3,8}$/.test(word) ? run + 1 : 0;
    if (run >= 12) return true;
  }
  return false;
}

// A bare 64-hex string outside the address field is treated as a possible
// private key. (In the address field it can be a legitimate public address
// on some chains, so it is allowed there — context matters.)
const looksLikeHexKey = (text) => /(?:^|[^0-9a-f])(?:0x)?[0-9a-f]{64}(?:[^0-9a-f]|$)/i.test(String(text || ""));

const clean = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const hasControl = (v) => /[\u0000-\u001f\u007f]/.test(v);

// Validates a project suggestion from the web form or the bot.
// Returns { ok: true, value: {name, chain, address, link, why} } with
// optional fields as null, or { ok: false, errors: [...] }.
// A valid suggestion is a research lead only — never a listing.
export function validateSuggestion(input) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["Send a project name and chain."] };
  }
  const name = clean(input.name);
  const chain = clean(input.chain);
  const address = typeof input.address === "string" ? input.address.trim() : "";
  const linkRaw = typeof input.link === "string" ? input.link.trim() : "";
  const why = typeof input.why === "string" ? input.why.trim() : "";

  // Secret check first, on every field, before anything is stored or echoed.
  for (const [field, value] of [["name", name], ["chain", chain], ["address", address], ["link", linkRaw], ["why", why]]) {
    if (value && looksLikeSecret(value)) {
      return { ok: false, errors: ["That looks like a wallet seed phrase or private key. Never send those to anyone — we have not stored it."] };
    }
    if (field !== "address" && value && looksLikeHexKey(value)) {
      return { ok: false, errors: ["That looks like a private key. Never send those to anyone — we have not stored it."] };
    }
  }

  if (name.length < 2 || name.length > SUGGEST_LIMITS.name) errors.push(`Project name must be 2–${SUGGEST_LIMITS.name} characters.`);
  if (/[<>]/.test(name) || hasControl(name)) errors.push("Project name contains characters we cannot accept.");
  if (chain.length < 2 || chain.length > SUGGEST_LIMITS.chain) errors.push(`Chain must be 2–${SUGGEST_LIMITS.chain} characters.`);
  if (/[<>]/.test(chain) || hasControl(chain)) errors.push("Chain contains characters we cannot accept.");

  if (address) {
    if (address.length > SUGGEST_LIMITS.address) errors.push(`Address must be at most ${SUGGEST_LIMITS.address} characters.`);
    // Public addresses only: no spaces, no markup, no URL-ish strings.
    else if (!/^[A-Za-z0-9][A-Za-z0-9._:\-]{5,}$/.test(address)) errors.push("That does not look like a public contract address.");
  }

  let link = null;
  if (linkRaw) {
    link = safeHttpUrl(linkRaw);
    if (!link) errors.push("Link must be a full http:// or https:// URL.");
  }

  if (why.length > SUGGEST_LIMITS.why) errors.push(`Keep the reason under ${SUGGEST_LIMITS.why} characters.`);
  if (hasControl(why.replace(/[\n\r\t]/g, ""))) errors.push("Reason contains characters we cannot accept.");

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name, chain,
      address: address || null,
      link,
      why: why || null,
    },
  };
}
