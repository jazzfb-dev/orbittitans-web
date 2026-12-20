// Shared page shell for the website utilities (scanner, academy, watch,
// members). Same black/lime crown brand as public/index.html; styles live in
// public/styles.css plus public/web.css.
import { esc } from "../bot/core.js";

export { esc };

export const SITE = "https://orbittitans-web.jazzfb645.workers.dev";

// Education-only framing, required on research/scanner surfaces. Wording is
// deliberate: research and risk information, never a recommendation.
// Jaz's NFA clause, minimal text, identical everywhere it appears.
export const DISCLAIMER =
  "NFA. Education and research only, not financial advice or a recommendation. High risk: you can lose everything. DYOR.";
export const NFA_SHORT = "NFA · education only · high risk · DYOR";

export const NAV = [
  ["/scanner", "Scanner"],
  ["/scams", "Scam alerts"],
  ["/academy", "Academy"],
  ["/glossary", "Glossary"],
  ["/watch", "Project Watch"],
  ["/archive", "Archive"],
  ["/orbit", "Forum"],
  ["/member", "Member"],
];

export function page({ title, desc, path, body, script = "", ogType = "website", frameAncestors = "'none'", imgSrc = "'self' data:" }) {
  const url = SITE + path;
  const nav = NAV.map(([href, label]) =>
    `<a href="${href}"${path === href || path.startsWith(href + "/") ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return new Response(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${esc(title)} · OrbitTitans</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${esc(url)}" />
  <meta name="theme-color" content="#0a0b0a" />
  <meta name="color-scheme" content="dark" />
  <link rel="icon" href="/assets/brand/app-icon.svg" type="image/svg+xml" />
  <link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png" />
  <link rel="manifest" href="/site.webmanifest" />
  <meta property="og:type" content="${esc(ogType)}" />
  <meta property="og:site_name" content="OrbitTitans" />
  <meta property="og:url" content="${esc(url)}" />
  <meta property="og:title" content="${esc(title)} · OrbitTitans" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:image" content="${SITE}/assets/og.jpg" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@400;500;600;700&family=Inter+Tight:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/styles.css" />
  <link rel="stylesheet" href="/web.css" />
  ${script ? `<script src="${esc(script)}" defer></script>` : ""}
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="nav">
    <a class="brand" href="/" aria-label="OrbitTitans home">
      <img class="brand__logo" src="/assets/brand/logo-horizontal.svg" alt="OrbitTitans" width="182" height="26" />
    </a>
    <nav class="nav__links web-nav" aria-label="Utilities">${nav}</nav>
    <a class="btn btn--ghost btn--sm" href="https://t.me/ObritTitansBot" target="_blank" rel="noopener">Open the bot</a>
  </header>
  <main id="main" class="web-main">
${body}
  </main>
  <footer class="web-footer">
    <p>${esc(DISCLAIMER)}</p>
    <p>
      <a href="/">Home</a> · <a href="/how-we-vet">How we vet projects</a> ·
      <a href="https://t.me/OrbitTitans_Intel" target="_blank" rel="noopener">Channel</a> ·
      <a href="https://t.me/OrbitVault_web" target="_blank" rel="noopener">Vault</a> ·
      <a href="/terms.html">Terms</a> · <a href="/privacy.html">Privacy</a>
    </p>
    <p class="muted">Admins never DM first. If someone offers help in DMs, it is a scam.</p>
  </footer>
</body>
</html>`, { headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
    "content-security-policy": `default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src ${imgSrc}; script-src 'self' https://telegram.org; connect-src 'self'; frame-ancestors ${frameAncestors}; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests`,
  } });
}

export const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });

// Reads a JSON body with a size cap; returns null on anything unusable.
export async function readJson(request, maxBytes = 8192) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > maxBytes) return null;
  const text = await request.text().catch(() => "");
  if (!text || text.length > maxBytes) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// D1 access that degrades gracefully before a migration is applied:
// a missing table reads as empty instead of 500ing the page.
export async function safeAll(env, sql, ...args) {
  if (!env.DB) return [];
  try { return (await env.DB.prepare(sql).bind(...args).all()).results || []; }
  catch (err) { console.warn("db read failed", String(err?.message || err)); return []; }
}
export async function safeFirst(env, sql, ...args) {
  const rows = await safeAll(env, sql, ...args);
  return rows[0] ?? null;
}
export async function safeRun(env, sql, ...args) {
  if (!env.DB) return false;
  try { await env.DB.prepare(sql).bind(...args).run(); return true; }
  catch (err) { console.warn("db write failed", String(err?.message || err)); return false; }
}

// Fixed-window rate limit in the kv table. Returns true when allowed.
// Fails open if the DB/kv is unavailable (availability over strictness here;
// the expensive paths also cache).
export async function rateLimit(env, key, limit, windowSecs) {
  if (!env.DB) return true;
  const bucket = Math.floor(Date.now() / 1000 / windowSecs);
  const k = `rl:${key}:${bucket}`;
  try {
    const row = await env.DB.prepare("SELECT v FROM kv WHERE k = ?").bind(k).first();
    const count = Number(row?.v || 0);
    if (count >= limit) return false;
    await env.DB.prepare(
      "INSERT INTO kv (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1",
    ).bind(k).run();
    return true;
  } catch { return true; }
}

export const clientIp = (request) =>
  request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
