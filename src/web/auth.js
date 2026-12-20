// Telegram Mini App sign-in: verifies WebApp initData with the bot token
// (HMAC-SHA256, secret = HMAC("WebAppData", botToken)) per Telegram docs.
// No passwords, no sessions to store: the client sends initData on each
// request in the x-telegram-init-data header and we verify it fresh.
import { activeTier, botToken, db, TIERS } from "../bot/core.js";

const enc = new TextEncoder();
const MAX_AGE_SECS = 86400; // initData older than a day must be refreshed by reopening the Mini App

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

function safeEqual(a, b) {
  if (a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Returns the verified Telegram user object, or null. Pure given (initData, token, nowSecs).
export async function verifyInitData(initData, token, nowSecs = Math.floor(Date.now() / 1000)) {
  if (!initData || !token || initData.length > 8192) return null;
  let params;
  try { params = new URLSearchParams(initData); } catch { return null; }
  const hash = params.get("hash") || "";
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || nowSecs - authDate > MAX_AGE_SECS || authDate - nowSecs > 300) return null;
  const pairs = [];
  for (const [k, v] of params.entries()) if (k !== "hash") pairs.push(`${k}=${v}`);
  pairs.sort();
  const secret = await hmac(enc.encode("WebAppData"), token);
  const expected = hex(await hmac(secret, pairs.join("\n")));
  if (!safeEqual(expected, hash)) return null;
  try {
    const user = JSON.parse(params.get("user") || "null");
    if (!user || !Number.isInteger(user.id) || user.id <= 0) return null;
    return user;
  } catch { return null; }
}

// Resolves the signed-in member for a request: { user, row, tier, rank } or null.
export async function memberFromRequest(request, env) {
  const user = await verifyInitData(request.headers.get("x-telegram-init-data") || "", botToken(env));
  if (!user) return null;
  const row = await db.first(env, "SELECT * FROM users WHERE id = ?", user.id).catch(() => null);
  const tier = activeTier(row);
  return { user, row, tier, rank: tier ? TIERS[tier].rank : 0 };
}
