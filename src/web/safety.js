// Safety surfaces: /scanner, /scams, /how-we-vet (+ their APIs).
// Education only, risk flags only — no trading links, no recommendations.
// Coordinator wires handle() into worker.js; see report for exact routes.
import { memberFromRequest } from "./auth.js";
import { clientIp, DISCLAIMER, esc, json, page, rateLimit, readJson, safeAll, safeRun } from "./layout.js";
import { CHAINS, runScan, ScanError } from "./scanner-core.js";

const nowSecs = () => Math.floor(Date.now() / 1000);
const methodNotAllowed = () => json({ error: "method_not_allowed" }, 405);

/* ---------- seed scam alerts (always shown; DB rows add to these) ---------- */

export const SEED_ALERTS = [
  {
    id: "seed-fake-accounts",
    title: "Fake OrbitTitans accounts",
    severity: "high",
    body: "Impostors copy our name, crown logo and posts. The real places are the channel @OrbitTitans_Intel, the Vault @OrbitVault_web and the bot @ObritTitansBot. Any other spelling — extra letters, underscores, “support” or “admin” in the name — is fake, however real it looks.",
  },
  {
    id: "seed-admins-never-dm",
    title: "Admins never DM first",
    severity: "high",
    body: "Nobody from OrbitTitans will message you first offering help, a deal, a recovery service or a private opportunity. If someone DMs you first claiming to be us, it is a scam. Block and report them in Telegram, then tell us via the report form below.",
  },
  {
    id: "seed-phishing",
    title: "Phishing patterns to know",
    severity: "medium",
    body: "Watch for: “verify your wallet” links, airdrop claim pages asking you to connect and sign, fake support chats, QR codes sent in DMs, and anyone asking for your seed phrase or private key. We will never ask for those. A signature can empty a wallet — read what you sign, or do not sign.",
  },
  {
    id: "seed-report",
    title: "How to report a scam",
    severity: "info",
    body: "Use the report form on this page with the username, link or address involved and what happened. Reports are reviewed by a human and are never published automatically. In Telegram, also tap Report on the message/account so Telegram can act.",
  },
];

const SEVERITIES = new Set(["high", "medium", "info"]);
const cleanField = (v, max) =>
  typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "";

async function scamAlerts(env) {
  const rows = await safeAll(env,
    "SELECT id, title, body, severity, created_at FROM scam_alerts WHERE active = 1 ORDER BY created_at DESC LIMIT 50");
  const fromDb = rows.map((r) => ({
    id: `db-${Number(r.id) || 0}`,
    title: cleanField(String(r.title ?? ""), 160),
    body: cleanField(String(r.body ?? ""), 2000),
    severity: SEVERITIES.has(r.severity) ? r.severity : "info",
    created_at: Number(r.created_at) || null,
  })).filter((a) => a.title && a.body);
  return [...SEED_ALERTS, ...fromDb];
}

/* ---------- report validation (exported for tests) ---------- */

export function validateReport(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { error: "Send a JSON object with a details field." };
  const details = cleanField(input.details, 2000);
  const reporter = cleanField(input.reporter, 120);
  if (typeof input.details !== "string" || details.length < 10)
    return { error: "Tell us a little more (at least 10 characters): who, where, and what happened." };
  if (input.reporter !== undefined && typeof input.reporter !== "string")
    return { error: "Reporter must be text." };
  return { reporter: reporter || null, details };
}

/* ---------- pages ---------- */

function scannerPage() {
  const options = Object.entries(CHAINS)
    .map(([key, c]) => `<option value="${esc(key)}">${esc(c.label)}</option>`).join("");
  const body = `
  <p class="eyebrow"><span class="dot"></span> Safety</p>
  <h1>Token risk scanner</h1>
  <p>Paste a contract address to see risk flags: honeypot signs, taxes, owner powers,
     liquidity, holder concentration and more. Flags are warnings to investigate —
     a clean-looking result is <strong>not</strong> a safety guarantee.</p>
  <form class="tool" id="scan-form">
    <label class="sr-only" for="scan-chain">Chain</label>
    <select id="scan-chain" name="chain">${options}</select>
    <label class="sr-only" for="scan-address">Contract address</label>
    <input type="text" id="scan-address" name="address" placeholder="Contract address (0x… or TON)"
      autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="80" required />
    <button class="btn btn--lime" type="submit" id="scan-submit">Scan for flags</button>
  </form>
  <p class="muted">Free: 3 scans a day here. Pro members scan without the daily cap in the bot with <span class="mono">/scan</span>.
     Results are cached for an hour. Data: GoPlus and DexScreener (public APIs).</p>
  <div id="scan-results" aria-live="polite" aria-atomic="false"></div>
  <h2>How to read this</h2>
  <ul>
    <li><strong>Red</strong> — serious flags (for example a honeypot sign or extreme tax).</li>
    <li><strong>Amber</strong> — risk flags worth understanding before anything else.</li>
    <li><strong>Grey</strong> — no major flags found, or not enough data. Grey is the best result this tool gives; there is no “safe” verdict.</li>
    <li><strong>Unknown</strong> means the data source did not answer that check. Unknown is not reassuring.</li>
  </ul>
  <p>See also: <a class="inline-link" href="/scams">scam alerts</a> ·
     <a class="inline-link" href="/how-we-vet">how we vet projects</a>.</p>
`;
  return page({
    title: "Token risk scanner",
    desc: "Check a token contract for risk flags: honeypot signs, taxes, owner powers, liquidity and holder concentration. Education only, NFA.",
    path: "/scanner", body, script: "/scanner.js",
  });
}

async function scamsPage(env) {
  const alerts = await scamAlerts(env);
  const cards = alerts.map((a) => `
    <article class="card">
      <h3>${esc(a.title)} <span class="badge ${a.severity === "high" ? "badge--red" : a.severity === "medium" ? "badge--amber" : "badge--grey"}">${esc(a.severity)}</span></h3>
      <p>${esc(a.body)}</p>
    </article>`).join("");
  const body = `
  <p class="eyebrow"><span class="dot"></span> Safety</p>
  <h1>Scam alerts</h1>
  <p>Known scams and impersonation patterns around OrbitTitans and Web3 generally.
     Admins never DM first — if someone offers help in DMs, it is a scam.</p>
  <div id="scam-list">${cards}
  </div>
  <h2>Report a scam</h2>
  <p>Tell us who, where, and what happened. Reports are reviewed by a human and
     never published automatically. Do not include seed phrases, private keys or passwords.</p>
  <form class="tool" id="report-form">
    <label class="sr-only" for="report-reporter">Your Telegram username (optional)</label>
    <input type="text" id="report-reporter" name="reporter" placeholder="Your Telegram @username (optional)"
      autocomplete="off" maxlength="120" />
    <label class="sr-only" for="report-details">What happened</label>
    <textarea id="report-details" name="details" maxlength="2000" required
      placeholder="Who contacted you, from which account/link/address, and what they asked you to do…"></textarea>
    <button class="btn btn--lime" type="submit" id="report-submit">Send report for review</button>
  </form>
  <div id="report-status" aria-live="polite"></div>
`;
  return page({
    title: "Scam alerts",
    desc: "Fake OrbitTitans accounts, admins-never-DM-first rule, phishing patterns, and how to report a scam.",
    path: "/scams", body, script: "/scams.js",
  });
}

const VET_CHECKS = [
  ["Contract verified", "Is the source code verified/open so behaviour can be inspected, not just trusted?"],
  ["Sell test / honeypot signs", "Can holders actually sell, in full, or are there honeypot or sell-block signs?"],
  ["Taxes — and whether they can change", "What are the buy/sell taxes today, and can the owner raise them later?"],
  ["Owner powers", "Can the owner mint, pause transfers, blacklist wallets, edit balances or self-destruct?"],
  ["Ownership", "Is ownership renounced, or behind a timelock/multisig — or can one address act instantly?"],
  ["Proxy / upgradeability", "Is it an upgradeable proxy whose rules could be replaced after people join?"],
  ["Liquidity", "How deep is the liquidity, how much is locked, and for how long? Thin or unlocked liquidity can vanish."],
  ["Holder concentration", "How much do the top holders control, and are team wallets identified and vesting?"],
  ["Age and track record", "How old are the token and its trading pair, and what has actually happened in that time?"],
  ["Team and socials", "Is the team identifiable with a track record, and are the social accounts genuine and consistent?"],
  ["Product reality", "Is there a working product people use, or only promises, renders and a roadmap?"],
  ["Community conduct", "Does the community allow hard questions, or is it paid shilling, deleted criticism and DM sales?"],
];

function vetPage() {
  const items = VET_CHECKS.map(([title, text], i) =>
    `<li><span class="mark" aria-hidden="true">${i + 1}.</span><span><strong>${esc(title)}.</strong> ${esc(text)}</span></li>`).join("");
  const body = `
  <p class="eyebrow"><span class="dot"></span> Safety</p>
  <h1>How we vet projects</h1>
  <p>Every project we discuss in research gets run through the same 12 checks.
     Passing them is not an endorsement and not a safety guarantee — it only means
     the obvious flags were not found on the day we looked. Rules, owners and
     liquidity can change after any check.</p>
  <ol class="checks">${items}</ol>
  <h2>Conflicts policy</h2>
  <ul>
    <li><strong>No paid placements.</strong> Projects cannot pay to be researched, featured or described positively. If something is ever sponsored, it will be labelled as such, in the post itself.</li>
    <li><strong>Team holdings.</strong> If anyone on the OrbitTitans team holds a position in something we discuss, we say so in that discussion. Assume the team may hold what it talks about unless we state otherwise.</li>
    <li><strong>Same information.</strong> Members do not get a private “early” version of research to act on ahead of everyone else; tiers change depth and access, not a head start on a call.</li>
    <li><strong>Corrections.</strong> If a check was wrong or a project changes, we update the record and say what changed.</li>
  </ul>
  <p>Run the contract checks yourself in the <a class="inline-link" href="/scanner">risk scanner</a>,
     and check <a class="inline-link" href="/scams">scam alerts</a> before trusting any account or link.</p>
`;
  return page({
    title: "How we vet projects",
    desc: "The 12-check OrbitTitans vetting checklist and conflicts policy: no paid placements, team holdings disclosed, education only.",
    path: "/how-we-vet", body,
  });
}

/* ---------- router ---------- */

export async function handle(request, env, c, url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const isGet = request.method === "GET" || request.method === "HEAD";

  if (path === "/scanner") return isGet ? scannerPage() : methodNotAllowed();
  if (path === "/scams") return isGet ? scamsPage(env) : methodNotAllowed();
  if (path === "/how-we-vet") return isGet ? vetPage() : methodNotAllowed();

  if (path === "/api/scan") {
    if (request.method !== "POST") return methodNotAllowed();
    const input = await readJson(request, 4096);
    if (!input || typeof input !== "object" || Array.isArray(input))
      return json({ error: "invalid_request", message: "Send JSON with chain and address." }, 400);
    // Optional: a verified Mini App member gets their tier recognised (Pro+ = no daily cap).
    const member = await memberFromRequest(request, env).catch(() => null);
    try {
      const result = await runScan(env, {
        chain: input.chain, address: input.address,
        userId: member?.user?.id ?? null, ip: clientIp(request),
      });
      return json(result);
    } catch (err) {
      if (err instanceof ScanError)
        return json({ error: err.code, message: err.message }, err.status);
      console.error("scan failed", err);
      return json({ error: "upstream", message: "The scan could not be completed. Try again in a minute." }, 502);
    }
  }

  if (path === "/api/scams") {
    if (!isGet) return methodNotAllowed();
    return json({ alerts: await scamAlerts(env), disclaimer: DISCLAIMER });
  }

  if (path === "/api/scams/report") {
    if (request.method !== "POST") return methodNotAllowed();
    const input = await readJson(request, 8192);
    const valid = validateReport(input);
    if (valid.error) return json({ error: "invalid_report", message: valid.error }, 400);
    if (!(await rateLimit(env, `scam-report:ip:${clientIp(request)}`, 5, 86400)))
      return json({ error: "rate_limited", message: "Report limit reached for today (5). If it is urgent, message the team in the Vault." }, 429);
    const stored = await safeRun(env,
      "INSERT INTO scam_reports (reporter, details, created_at, status) VALUES (?, ?, ?, 'new')",
      valid.reporter, valid.details, nowSecs());
    if (!stored)
      return json({ error: "reports_unavailable", message: "Reports are not being stored right now. Please tell the team in the Vault instead." }, 503);
    return json({ ok: true, message: "Thanks — report received for human review. Reports are never published automatically." }, 201);
  }

  return null;
}
