// The Orbit sign-in. Two ways in, both resolving to a Telegram user id:
//
// 1. Inside Telegram (Mini App): initData in the x-telegram-init-data header,
//    verified by verifyInitData (src/web/auth.js) on every request.
// 2. On the website: "Log in with Telegram" over OpenID Connect with PKCE
//    (https://core.telegram.org/bots/telegram-login). The server does the
//    code exchange, checks the id_token signature against Telegram's JWKS
//    and the iss/aud/exp/nonce claims, then sets an HttpOnly session cookie.
//    Only a SHA-256 of that cookie is stored (orbit_sessions).
//
// Website login needs TG_CLIENT_ID (var) and TG_CLIENT_SECRET (secret) from
// BotFather > Login Widget, with SITE_URL and SITE_URL/orbit/auth/callback
// added as Allowed URLs. Without them the login button explains how to open
// the forum from the bot instead.
import { activeTier, botToken, db, isAdmin, now, TIERS } from "../bot/core.js";
import { verifyInitData } from "./auth.js";
import { safeFirst, safeRun } from "./layout.js";
import { impersonates } from "./forum-core.js";

const enc = new TextEncoder();
const ISSUER = "https://oauth.telegram.org";
const SESSION_COOKIE = "ot_s";
const STATE_COOKIE = "ot_oidc";
const SESSION_SECS = 30 * 86400;
const STATE_SECS = 600;

export const oidcEnabled = (env) => !!(env.TG_CLIENT_ID && env.TG_CLIENT_SECRET);

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256Hex = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmacB64(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length || !a.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) {
      try { return decodeURIComponent(part.slice(i + 1)); } catch { return ""; } // malformed % escapes must not 500 the page
    }
  }
  return "";
}
const cookie = (name, value, maxAge, path = "/") =>
  `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// Only same-site relative paths survive as a post-login destination.
export const safeNext = (next) => (/^\/orbit(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9=&%\-_.]*)?$/.test(String(next || "")) ? next : "/orbit");

// ---- OIDC -------------------------------------------------------------------

export async function loginRedirect(env, c, next) {
  const state = randomToken(18);
  const verifier = randomToken(48);
  const nonce = randomToken(18);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
  const payload = b64url(enc.encode(JSON.stringify({ s: state, v: verifier, n: nonce, next: safeNext(next), e: now() + STATE_SECS })));
  const signed = `${payload}.${await hmacB64(env.TG_CLIENT_SECRET, payload)}`;
  const auth = new URL(`${ISSUER}/auth`);
  auth.search = new URLSearchParams({
    client_id: String(env.TG_CLIENT_ID),
    redirect_uri: `${c.site}/orbit/auth/callback`,
    response_type: "code",
    scope: "openid profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return new Response(null, { status: 302, headers: { location: auth.toString(), "set-cookie": cookie(STATE_COOKIE, signed, STATE_SECS, "/orbit/auth"), "cache-control": "no-store" } });
}

let jwksCache = { at: 0, keys: [] };
async function jwks(force = false) {
  if (!force && jwksCache.keys.length && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetch(`${ISSUER}/.well-known/jwks.json`);
  const data = await res.json();
  jwksCache = { at: Date.now(), keys: Array.isArray(data?.keys) ? data.keys : [] };
  return jwksCache.keys;
}
export const _resetJwks = () => { jwksCache = { at: 0, keys: [] }; };

const ALGS = {
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  ES256: { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" },
};

// Verifies a compact JWS id_token. Returns the claims or null.
export async function verifyIdToken(idToken, { audience, nonce, nowSecs = now() }) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  } catch { return null; }
  const alg = ALGS[header?.alg];
  if (!alg) return null;
  for (const force of [false, true]) {
    const keys = (await jwks(force).catch(() => [])).filter((k) => (!header.kid || k.kid === header.kid));
    for (const jwk of keys) {
      try {
        const key = await crypto.subtle.importKey("jwk", jwk, alg.name === "ECDSA" ? { name: "ECDSA", namedCurve: "P-256" } : alg, false, ["verify"]);
        const ok = await crypto.subtle.verify(alg.name === "ECDSA" ? { name: "ECDSA", hash: "SHA-256" } : alg, key, fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
        if (!ok) continue;
        const aud = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
        if (claims.iss !== ISSUER || !aud.includes(String(audience))) return null;
        if (!Number.isFinite(claims.exp) || claims.exp < nowSecs - 60) return null;
        if (claims.iat != null && (!Number.isFinite(claims.iat) || claims.iat > nowSecs + 300 || claims.iat < nowSecs - 3600)) return null;
        if (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > nowSecs + 60)) return null;
        if (nonce && claims.nonce !== nonce) return null;
        return claims;
      } catch { /* try the next key */ }
    }
    if (keys.length) break; // a matching key existed and failed: don't refetch
  }
  return null;
}

export async function loginCallback(request, env, c, url) {
  const fail = (why) => new Response(null, { status: 302, headers: { location: `/orbit?login=${encodeURIComponent(why)}`, "set-cookie": cookie(STATE_COOKIE, "", 0, "/orbit/auth"), "cache-control": "no-store" } });
  const raw = readCookie(request, STATE_COOKIE);
  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !safeEqual(sig, await hmacB64(env.TG_CLIENT_SECRET, payload))) return fail("expired");
  let st;
  try { st = JSON.parse(new TextDecoder().decode(fromB64url(payload))); } catch { return fail("expired"); }
  if (!st || st.e < now() || !safeEqual(st.s, url.searchParams.get("state"))) return fail("expired");
  const code = url.searchParams.get("code");
  if (!code || code.length > 512) return fail("cancelled");

  let token;
  try {
    const res = await fetch(`${ISSUER}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${btoa(`${env.TG_CLIENT_ID}:${env.TG_CLIENT_SECRET}`)}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${c.site}/orbit/auth/callback`, client_id: String(env.TG_CLIENT_ID), code_verifier: st.v }).toString(),
    });
    token = await res.json();
  } catch { return fail("failed"); }
  const claims = await verifyIdToken(token?.id_token, { audience: env.TG_CLIENT_ID, nonce: st.n });
  const id = Number(claims?.id ?? claims?.sub);
  if (!claims || !Number.isSafeInteger(id) || id <= 0) return fail("failed");

  const user = { id, first_name: claims.given_name || claims.name || "Titan", username: claims.preferred_username || null };
  await ensureUser(env, c, user);
  await safeRun(env, "DELETE FROM orbit_sessions WHERE user_id = ? AND expires_at <= ?", id, now());
  const session = randomToken(32);
  await safeRun(env, "INSERT INTO orbit_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", await sha256Hex(session), id, now(), now() + SESSION_SECS);
  const headers = new Headers({ location: safeNext(st.next), "cache-control": "no-store" });
  headers.append("set-cookie", cookie(SESSION_COOKIE, session, SESSION_SECS));
  headers.append("set-cookie", cookie(STATE_COOKIE, "", 0, "/orbit/auth"));
  return new Response(null, { status: 302, headers });
}

export async function logout(request, env) {
  const s = readCookie(request, SESSION_COOKIE);
  if (s) await safeRun(env, "DELETE FROM orbit_sessions WHERE token_hash = ?", await sha256Hex(s));
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": cookie(SESSION_COOKIE, "", 0) } });
}

// ---- Viewer -------------------------------------------------------------------

// Adds the person to users (shared with the bot) and orbit_profiles.
const cleanName = (x, n) => String(x || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, n);

export async function ensureUser(env, c, u) {
  const username = cleanName(u.username, 64) || null;
  const name = cleanName(u.first_name || username || "Titan", 40) || "Titan";
  await safeRun(env,
    `INSERT INTO users (id, username, first_name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = COALESCE(excluded.username, users.username), first_name = COALESCE(excluded.first_name, users.first_name)`,
    u.id, username, name, now());
  const team = await isAdmin(env, c, u.id).catch(() => false);
  // Names that pretend to be staff are shown as "Titan <id>" instead.
  const display = impersonates(name, team) || impersonates(username, team) ? `Titan ${String(u.id).slice(-4)}` : name;
  await safeRun(env,
    `INSERT INTO orbit_profiles (user_id, display_name, username, joined_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, username = excluded.username`,
    u.id, display, impersonates(username, team) ? null : username, now());
}

async function sessionUser(request, env) {
  const s = readCookie(request, SESSION_COOKIE);
  if (!s || s.length > 100) return null;
  const row = await safeFirst(env, "SELECT user_id FROM orbit_sessions WHERE token_hash = ? AND expires_at > ?", await sha256Hex(s), now());
  if (!row) return null;
  const u = await db.first(env, "SELECT * FROM users WHERE id = ?", row.user_id).catch(() => null);
  return u ? { id: u.id, first_name: u.first_name, username: u.username } : null;
}

// Who is asking: { id, name, username, tier, rank, team, profile, via } or null.
async function viewerFromUser(env, c, user, via) {
  if (!user) return null;
  const row = await db.first(env, "SELECT * FROM users WHERE id = ?", user.id).catch(() => null);
  let profile = await safeFirst(env, "SELECT * FROM orbit_profiles WHERE user_id = ?", user.id);
  if (!profile) { await ensureUser(env, c, user); profile = await safeFirst(env, "SELECT * FROM orbit_profiles WHERE user_id = ?", user.id); }
  const tier = activeTier(row);
  const team = await isAdmin(env, c, user.id).catch(() => false);
  return {
    id: user.id,
    name: profile?.display_name || user.first_name || "Titan",
    username: profile?.username || null,
    tier,
    rank: team ? 99 : tier ? TIERS[tier].rank : 0,
    team,
    profile,
    via,
  };
}

export async function viewer(request, env, c) {
  const initData = request.headers.get("x-telegram-init-data");
  if (initData) {
    const user = await verifyInitData(initData, botToken(env));
    if (user) { await ensureUser(env, c, user); return viewerFromUser(env, c, user, "telegram"); }
  }
  const user = await sessionUser(request, env);
  return user ? viewerFromUser(env, c, user, "web") : null;
}

// Live chat tickets. Browsers cannot set headers on a WebSocket, and putting
// raw initData in the socket URL would leak a reusable credential into logs.
// Instead the client swaps initData (header, over POST) for a 60-second,
// space-bound ticket; only that ticket rides in the socket URL.
const TICKET_SECS = 60;
export async function mintChatTicket(env, userId, space) {
  const secret = botToken(env);
  if (!secret) return null;
  const payload = b64url(enc.encode(JSON.stringify({ u: userId, s: space, e: now() + TICKET_SECS })));
  return `${payload}.${await hmacB64(`orbit-chat:${secret}`, payload)}`;
}
export async function viewerFromChatTicket(env, c, ticket, space) {
  const secret = botToken(env);
  const [payload, sig] = String(ticket || "").split(".");
  if (!secret || !payload || !sig || !safeEqual(sig, await hmacB64(`orbit-chat:${secret}`, payload))) return null;
  let t;
  try { t = JSON.parse(new TextDecoder().decode(fromB64url(payload))); } catch { return null; }
  if (!t || t.s !== space || !Number.isSafeInteger(t.u) || t.u <= 0 || t.e < now()) return null;
  const row = await db.first(env, "SELECT * FROM users WHERE id = ?", t.u).catch(() => null);
  if (!row) return null;
  return viewerFromUser(env, c, { id: row.id, first_name: row.first_name, username: row.username }, "telegram");
}

// Mutations must come from our own pages: a custom header forces a CORS
// preflight we never answer, and a present Origin must be ours.
export function sameOrigin(request, url) {
  if (request.headers.get("x-orbit") !== "1") return false;
  const origin = request.headers.get("origin");
  return !origin || origin === url.origin;
}
