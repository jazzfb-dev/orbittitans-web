// Web3 Toolkit (Pro): watchlist prices from CoinGecko and one-shot price alerts checked hourly.
import { activeTier, isAdmin } from "../core.js";
import { answer, api, cb, db, edit, esc, kb, need, now, say } from "./kit.js";

export const COINS = {
  btc: "bitcoin", eth: "ethereum", ton: "the-open-network", sol: "solana", usdt: "tether", usdc: "usd-coin",
  bnb: "binancecoin", xrp: "ripple", ada: "cardano", doge: "dogecoin", avax: "avalanche-2", dot: "polkadot",
  link: "chainlink", matic: "polygon-ecosystem-token", pol: "polygon-ecosystem-token", arb: "arbitrum",
  op: "optimism", ltc: "litecoin", trx: "tron", atom: "cosmos", near: "near", uni: "uniswap", aave: "aave",
  not: "notcoin", sui: "sui", apt: "aptos",
};
const DEFAULTS = ["btc", "eth", "ton", "sol"];
const MAX_WATCH = 15;
const MAX_ALERTS = 10;
const FOOTER = "<i>Prices from CoinGecko. Education only. Not financial advice.</i>";
const DOWN = "Prices are unavailable right now, try again in a minute.";
const API = "https://api.coingecko.com/api/v3/simple/price";

const norm = (s) => String(s || "").trim().toLowerCase().replace(/^\$/, "");
const unknownText = (sym) =>
  `I don't know <b>${esc(sym.toUpperCase())}</b> yet. Try one of: ${Object.keys(COINS).slice(0, 8).map((s) => s.toUpperCase()).join(", ")} and more.`;

// Fetches USD prices for ticker symbols. Returns { btc: { usd, change } } or null when CoinGecko fails.
export async function fetchPrices(symbols, env = null) {
  const cacheKey = `prices:${[...new Set(symbols)].sort().join(",")}`;
  if (env?.DB) {
    const hit = await db.get(env, cacheKey).catch(() => null);
    if (hit) { try { const { at, out } = JSON.parse(hit); if (Date.now() - at < 60000) return out; } catch {} }
  }
  const ids = [...new Set(symbols.map((s) => COINS[s]).filter(Boolean))];
  if (!ids.length) return {};
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${API}?ids=${ids.join(",")}&vs_currencies=usd&include_24hr_change=true`, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== "object") return null;
    const out = {};
    for (const s of symbols) {
      const d = data[COINS[s]];
      if (d && Number.isFinite(Number(d.usd))) out[s] = { usd: Number(d.usd), change: Number.isFinite(Number(d.usd_24h_change)) ? Number(d.usd_24h_change) : null };
    }
    if (env?.DB) await db.set(env, cacheKey, JSON.stringify({ at: Date.now(), out })).catch(() => {});
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function money(n) {
  const v = Number(n);
  const digits = v >= 10000 ? 0 : v >= 1 ? 2 : v >= 0.01 ? 4 : 8;
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v >= 10000 ? 0 : Math.min(digits, 2), maximumFractionDigits: digits });
}

// Accepts 65000, 65,000, $65000, 65k, 1.2m.
export function parsePrice(s) {
  const m = /^\$?([0-9][0-9,]*(?:\.[0-9]+)?|\.[0-9]+)([km])?$/i.exec(String(s || "").trim());
  if (!m) return null;
  const v = Number(m[1].replace(/,/g, "")) * (m[2] ? (m[2].toLowerCase() === "k" ? 1e3 : 1e6) : 1);
  return Number.isFinite(v) && v > 0 && v < 1e12 ? v : null;
}

async function watchlist(env, userId) {
  const rows = await db.all(env, "SELECT symbol FROM watchlist WHERE user_id = ? ORDER BY created_at, symbol", userId);
  return rows.map((r) => r.symbol).filter((s) => COINS[s]);
}

async function pricesText(env, userId) {
  const mine = await watchlist(env, userId);
  const syms = mine.length ? mine : DEFAULTS;
  const prices = await fetchPrices(syms, env);
  const head = "◆ <b>WEB3 TOOLKIT</b>\n\n";
  if (!prices || !Object.keys(prices).length) return `${head}${DOWN}`;
  const w = Math.max(...syms.map((s) => s.length));
  const lines = syms.filter((s) => prices[s]).map((s) => {
    const p = prices[s];
    const ch = p.change === null ? "" : `${p.change >= 0 ? "▲" : "▼"} ${Math.abs(p.change).toFixed(2)}%`;
    return `${s.toUpperCase().padEnd(w)}  ${money(p.usd).padStart(12)}  ${ch}`;
  });
  const note = mine.length ? "" : "\n<i>Showing defaults. Add coins with /watch btc eth</i>";
  return `${head}<pre>${esc(lines.join("\n"))}</pre>${note}\n\n${FOOTER}`;
}

const homeKb = () => kb([cb("🔄 Refresh", "tk:p"), cb("🔔 Alerts", "tk:a")], [cb("🏛 Hub", "hub")]);

async function alertsView(env, userId) {
  const rows = await db.all(env, "SELECT * FROM price_alerts WHERE user_id = ? AND active = 1 ORDER BY id", userId);
  const head = "◆ <b>PRICE ALERTS</b>\n\n";
  const back = [cb("‹ Back", "tk:home"), cb("🏛 Hub", "hub")];
  if (!rows.length) return { text: `${head}No active alerts.\n\nCreate one with\n<code>/alert btc above 100000</code>\n\nAlerts are checked every hour and fire once.`, markup: kb(back) };
  const lines = rows.map((r, i) => `${i + 1}. <b>${esc(r.symbol.toUpperCase())}</b> ${r.direction === "above" ? "above" : "below"} ${money(r.price)}`);
  const buttons = rows.map((r, i) => [cb(`✖ ${i + 1}. ${r.symbol.toUpperCase()} ${r.direction} ${money(r.price)}`, `tk:x:${r.id}`)]);
  return { text: `${head}${lines.join("\n")}\n\n<i>${rows.length}/${MAX_ALERTS} active. Checked every hour, each fires once.</i>`, markup: kb(...buttons, back) };
}

async function addWatch(ctx, chatId, arg) {
  const syms = [...new Set(String(arg || "").split(/[\s,]+/).map(norm).filter(Boolean))];
  if (!syms.length) return say(ctx, chatId, "Add coins to your watchlist like this:\n<code>/watch btc eth ton</code>");
  const bad = syms.find((s) => !COINS[s]);
  if (bad) return say(ctx, chatId, unknownText(bad));
  const have = await watchlist(ctx.env, ctx.user.id);
  const fresh = syms.filter((s) => !have.includes(s));
  if (have.length + fresh.length > MAX_WATCH) return say(ctx, chatId, `Your watchlist holds up to ${MAX_WATCH} coins. You have ${have.length}. Remove one with <code>/unwatch btc</code>.`);
  let t = now();
  for (const s of fresh) await db.run(ctx.env, "INSERT OR IGNORE INTO watchlist (user_id, symbol, created_at) VALUES (?, ?, ?)", ctx.user.id, s, t++);
  const list = [...have, ...fresh].map((s) => s.toUpperCase()).join(", ");
  return say(ctx, chatId, `${fresh.length ? "✅ Added." : "Already on your list."}\n\nWatchlist: <b>${esc(list)}</b>\n\nSee prices with /prices`, kb([cb("📈 Prices", "tk:home")]));
}

async function removeWatch(ctx, chatId, arg) {
  const s = norm(String(arg || "").split(/[\s,]+/)[0]);
  if (!s) return say(ctx, chatId, "Remove a coin like this:\n<code>/unwatch btc</code>");
  const r = await db.run(ctx.env, "DELETE FROM watchlist WHERE user_id = ? AND symbol = ?", ctx.user.id, s);
  if (!r?.meta?.changes) return say(ctx, chatId, `<b>${esc(s.toUpperCase())}</b> is not on your watchlist.`);
  return say(ctx, chatId, `Removed <b>${esc(s.toUpperCase())}</b> from your watchlist.`, kb([cb("📈 Prices", "tk:home")]));
}

async function createAlert(ctx, chatId, arg) {
  const usage = "Create an alert like this:\n<code>/alert btc above 100000</code>\n<code>/alert eth below 2500</code>";
  const [rawSym, rawDir, rawPrice, ...extra] = String(arg || "").trim().split(/\s+/);
  if (!rawSym || !rawDir || !rawPrice || extra.length) return say(ctx, chatId, usage);
  const sym = norm(rawSym);
  if (!COINS[sym]) return say(ctx, chatId, unknownText(sym));
  const dir = { above: "above", over: "above", ">": "above", below: "below", under: "below", "<": "below" }[rawDir.toLowerCase()];
  if (!dir) return say(ctx, chatId, `Use <b>above</b> or <b>below</b>.\n\n${usage}`);
  const price = parsePrice(rawPrice);
  if (!price) return say(ctx, chatId, `The price must be a number above 0.\n\n${usage}`);
  const count = (await db.first(ctx.env, "SELECT COUNT(*) AS n FROM price_alerts WHERE user_id = ? AND active = 1", ctx.user.id))?.n || 0;
  if (count >= MAX_ALERTS) return say(ctx, chatId, `You have ${MAX_ALERTS} active alerts, the most allowed. Remove one with /alerts first.`);
  await db.run(ctx.env, "INSERT INTO price_alerts (user_id, symbol, direction, price, active, created_at) VALUES (?, ?, ?, ?, 1, ?)", ctx.user.id, sym, dir, price, now());
  return say(ctx, chatId, `🔔 Alert set: <b>${sym.toUpperCase()}</b> ${dir} ${money(price)}\n\nI check prices every hour and will message you once when it hits.`, kb([cb("🔔 My alerts", "tk:a"), cb("🏛 Hub", "hub")]));
}

async function listAlerts(ctx, chatId) {
  const v = await alertsView(ctx.env, ctx.user.id);
  return say(ctx, chatId, v.text, v.markup);
}

export default {
  name: "toolkit",
  hub: { label: "🧰 Toolkit", data: "tk:home", tier: "pro" },
  commands: {
    prices: { tier: "pro", run: async (ctx, chatId) => say(ctx, chatId, await pricesText(ctx.env, ctx.user.id), homeKb()) },
    watch: { tier: "pro", run: addWatch },
    unwatch: { tier: "pro", run: removeWatch },
    alert: { tier: "pro", run: createAlert },
    alerts: { tier: "pro", run: listAlerts },
  },
  callbacks: {
    prefix: "tk",
    run: async (ctx, q, parts) => {
      const chatId = q.message?.chat.id ?? q.from.id;
      await answer(ctx, q);
      if (!(await need(ctx, "pro", chatId))) return;
      const [action, id] = parts;
      if (action === "home" || action === "p") return edit(ctx, q, await pricesText(ctx.env, ctx.user.id), homeKb());
      if (action === "a") {
        const v = await alertsView(ctx.env, ctx.user.id);
        return edit(ctx, q, v.text, v.markup);
      }
      if (action === "x" && /^\d+$/.test(id || "")) {
        await db.run(ctx.env, "UPDATE price_alerts SET active = 0 WHERE id = ? AND user_id = ? AND active = 1", Number(id), ctx.user.id);
        const v = await alertsView(ctx.env, ctx.user.id);
        return edit(ctx, q, v.text, v.markup);
      }
    },
  },

  // Checks every active alert against one batched CoinGecko request. Never throws.
  hourly: async (env, c) => {
    const summary = { checked: 0, fired: 0, lapsed: 0 };
    try {
      const rows = await db.all(env, "SELECT a.*, u.tier, u.sub_until, u.bonus_days FROM price_alerts a LEFT JOIN users u ON u.id = a.user_id WHERE a.active = 1");
      if (!rows.length) return summary;
      const live = [];
      const admins = new Map();
      for (const r of rows) {
        if (!admins.has(r.user_id)) admins.set(r.user_id, await isAdmin(env, c, r.user_id).catch(() => false));
        const tier = activeTier(r);
        if ((tier && tier !== "scout") || admins.get(r.user_id)) live.push(r);
        else {
          await db.run(env, "UPDATE price_alerts SET active = 0 WHERE id = ?", r.id);
          summary.lapsed++;
        }
      }
      if (!live.length) return summary;
      const prices = await fetchPrices([...new Set(live.map((r) => r.symbol))], env);
      if (!prices) return { ...summary, error: "prices unavailable" };
      for (const r of live) {
        const p = prices[r.symbol];
        if (!p) continue;
        summary.checked++;
        const hit = r.direction === "above" ? p.usd >= r.price : p.usd <= r.price;
        if (!hit) continue;
        const res = await db.run(env, "UPDATE price_alerts SET active = 0, triggered_at = ? WHERE id = ? AND active = 1", now(), r.id);
        if (!res?.meta?.changes) continue;
        const sym = r.symbol.toUpperCase();
        const direction = r.direction === "above" ? "above" : "below";
        const sent = await api(env, "sendMessage", {
          chat_id: r.user_id, parse_mode: "HTML",
          text: `🔔 <b>${esc(sym)}</b> is ${direction} ${money(r.price)}\n\nNow: <b>${money(p.usd)}</b>${p.change === null ? "" : ` (${p.change >= 0 ? "▲" : "▼"} ${Math.abs(p.change).toFixed(2)}% 24h)`}\n\nThis alert has fired and is now off. Set again with\n<code>/alert ${esc(r.symbol)} ${direction} ${r.price}</code>\n\n${FOOTER}`,
          reply_markup: kb([cb("🔔 My alerts", "tk:a"), cb("🧰 Toolkit", "tk:home")]),
        });
        if (!sent) {
          // Delivery failed (blocked bot, Telegram hiccup): put the alert
          // back so the next hourly check can try again instead of losing it.
          await db.run(env, "UPDATE price_alerts SET active = 1, triggered_at = NULL WHERE id = ?", r.id);
          continue;
        }
        summary.fired++;
      }
      return summary;
    } catch (err) {
      console.error("toolkit hourly failed", err);
      return { ...summary, error: String(err?.message || err) };
    }
  },
};
