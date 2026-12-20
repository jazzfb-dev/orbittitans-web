// Shared helpers for premium modules. Every module is a plain object:
//
//   export default {
//     name: "academy",
//     hub: { label: "🎓 Academy", data: "ac:home", tier: "scout" },   // Members Hub button
//     commands: { academy: { tier: "scout", run: async (ctx, chatId, arg, m) => {} } },
//     adminCommands: { note: async (ctx, chatId, arg, m) => {} },     // admins only, private chat
//     callbacks: { prefix: "ac", run: async (ctx, q, parts) => {} },   // data "ac:..." (max 64 bytes)
//     hourly: async (env, c, date, slot) => {},                        // runs every hour (UK slot passed in)
//   };
//
// Command tiers are enforced by the router; callbacks must call `need(ctx, tier, chatId)` themselves.
import { activeTier, api, cb, db, esc, isAdmin, kb, now, TIERS, url } from "../core.js";

export { api, cb, db, esc, kb, now, TIERS, url };

export async function context(env, c, from) {
  const row = await db.first(env, "SELECT * FROM users WHERE id = ?", from.id);
  const tier = activeTier(row);
  const admin = await isAdmin(env, c, from.id);
  return { env, c, user: from, row, tier, admin, rank: admin ? 99 : tier ? TIERS[tier].rank : 0 };
}

export const has = (ctx, tier) => ctx.rank >= TIERS[tier].rank;

// Sends a friendly upsell when a member's tier is too low. Returns true if access is allowed.
export async function need(ctx, tier, chatId) {
  if (has(ctx, tier)) return true;
  const t = TIERS[tier];
  await api(ctx.env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `🔒 <b>${t.name} and above</b>\n\nThis is part of the ${t.name} membership (★${t.stars.toLocaleString("en-US")} a month). Upgrade any time, cancel any time.`,
    reply_markup: kb([cb(`♛ See ${t.name}`, `t:${tier}`)], [cb("All memberships", "m:tiers")]),
  });
  return false;
}

export const say = (ctx, chatId, text, markup) =>
  api(ctx.env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });

// Edits the message a button was pressed on (text or photo caption), or sends a new one.
export function edit(ctx, q, text, markup) {
  const base = { chat_id: q.message?.chat.id, message_id: q.message?.message_id, parse_mode: "HTML", reply_markup: markup };
  if (!q.message) return null;
  return q.message.photo || q.message.caption !== undefined
    ? api(ctx.env, "editMessageCaption", { ...base, caption: text })
    : api(ctx.env, "editMessageText", { ...base, text, link_preview_options: { is_disabled: true } });
}

export const answer = (ctx, q, extra = {}) => api(ctx.env, "answerCallbackQuery", { callback_query_id: q.id, ...extra });

// Everyone with an active membership at or above a tier, for announcements.
export async function membersAtLeast(env, tier) {
  const minRank = TIERS[tier].rank;
  const keys = Object.entries(TIERS).filter(([, t]) => t.rank >= minRank).map(([k]) => k);
  const rows = await db.all(env, `SELECT * FROM users WHERE tier IN (${keys.map(() => "?").join(",")})`, ...keys);
  const { activeTier: active } = await import("../core.js");
  return rows.filter((r) => active(r));
}

// Telegram allows about 30 messages a second; keep broadcasts well under that.
export async function broadcast(env, ids, payload) {
  let sent = 0;
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i++) {
    if (await api(env, "sendMessage", { ...payload, chat_id: unique[i] })) sent++;
    if (i < unique.length - 1) await new Promise((r) => setTimeout(r, 40));
  }
  return sent;
}
