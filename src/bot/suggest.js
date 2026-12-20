// /suggest <name> [link] — members suggest a project for the Project Watch
// desk to look at. Stored as a research lead only (status 'new'): never a
// listing, never auto-published, never auto-rated. Same validation as the
// website form (src/web/watch-core.js), so seed phrases / private keys and
// non-http(s) links are refused and never stored or echoed back.
import { api, db, esc, now } from "./core.js";
import { NFA_SHORT } from "../web/layout.js";
import { validateSuggestion } from "../web/watch-core.js";

const MAX_PER_DAY = 5;

const reply = (env, chatId, text) =>
  api(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });

// Fixed-window per-user limit in the kv table (same shape as the web
// rateLimit helper). Fails open if kv is unavailable; the insert below
// still has to succeed before we claim anything was stored.
async function withinLimit(env, userId) {
  const bucket = Math.floor(Date.now() / 1000 / 86400);
  const k = `rl:suggest:tg:${userId}:${bucket}`;
  try {
    const row = await db.first(env, "SELECT v FROM kv WHERE k = ?", k);
    if (Number(row?.v || 0) >= MAX_PER_DAY) return false;
    await db.run(env,
      "INSERT INTO kv (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1", k);
    return true;
  } catch { return true; }
}

// Splits "/suggest Some Project https://…" into name + optional link. A
// token that looks like a URL (any scheme) is treated as the link so the
// validator can reject javascript:/data: etc. instead of storing them as
// part of the name.
function parseArg(arg) {
  const tokens = String(arg || "").trim().split(/\s+/).filter(Boolean);
  const linkIdx = tokens.findIndex((t) =>
    /^(https?|javascript|data|vbscript|file):/i.test(t) || t.includes("://") || t.startsWith("//"));
  if (linkIdx < 0) return { name: tokens.join(" "), link: null };
  return {
    name: tokens.filter((_, i) => i !== linkIdx).join(" "),
    link: tokens[linkIdx],
  };
}

export async function suggestCommand(env, c, m, arg) {
  const chatId = m?.chat?.id;
  const userId = m?.from?.id;
  if (!chatId || !userId) return;

  const { name, link } = parseArg(arg);
  if (!name) {
    return reply(env, chatId,
      "Suggest a project for the Project Watch desk to look at:\n<code>/suggest Project name https://official-link.example</code>\n\n" +
      "The link is optional. Suggestions are research leads, not listings. Never send a wallet seed phrase or private key.\n\n" +
      `<i>${esc(NFA_SHORT)}</i>`);
  }

  const v = validateSuggestion({ name, chain: "not stated", link });
  if (!v.ok) {
    // Generic errors only — the rejected input is never echoed back.
    return reply(env, chatId, `${esc(v.errors[0])}\n\n<i>${esc(NFA_SHORT)}</i>`);
  }

  if (!env.DB) {
    return reply(env, chatId, "Suggestions are temporarily unavailable. Please try again later.");
  }
  if (!(await withinLimit(env, userId))) {
    return reply(env, chatId,
      `That is enough suggestions for today — try again tomorrow.\n\n<i>${esc(NFA_SHORT)}</i>`);
  }

  try {
    await db.run(env,
      `INSERT INTO watch_suggestions (name, chain, address, link, why, source, reporter, created_at, status)
       VALUES (?, ?, NULL, ?, NULL, 'telegram', ?, ?, 'new')`,
      v.value.name, v.value.chain, v.value.link, String(userId), now());
  } catch (err) {
    console.warn("watch suggestion store failed", String(err?.message || err));
    return reply(env, chatId, "Suggestions are temporarily unavailable. Please try again later.");
  }

  return reply(env, chatId,
    `Thanks — suggestion received: <b>${esc(v.value.name)}</b>.\n\n` +
    "Suggestions are research leads, not listings: suggesting a project does not get it reported on, rated or endorsed, and most suggestions will not become reports.\n\n" +
    `<i>${esc(NFA_SHORT)}</i>`);
}
