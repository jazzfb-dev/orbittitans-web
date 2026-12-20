// Shared helpers: config, Telegram API calls, D1 access, formatting.

// Keep in sync with the memberships section of public/index.html.
export const TIERS = {
  scout: { name: "Scout", stars: 250, rank: 1, blurb: "For curious newcomers building a solid base.", perks: ["Private members group", "Weekly market briefing", "Academy Foundations lessons", "Community AMAs"] },
  pro: { name: "Pro", stars: 750, rank: 2, blurb: "For active participants who want the full research desk.", perks: ["Everything in Scout", "Research desk notes for members", "Every Academy lesson", "Monthly live strategy session", "Early access to the Web3 Toolkit when it launches"] },
  council: { name: "Council", stars: 2500, rank: 3, blurb: "For builders, funds and operators.", perks: ["Everything in Pro", "Private Council chat", "Quarterly founder roundtables", "Priority research requests", "Early access to partner deals"] },
};
export const GRACE = 86400; // a day after the paid period ends before access is removed
export const SUB_PERIOD = 2592000; // 30 days, the only period Telegram allows for Stars subscriptions

export function config(env) {
  const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
  return {
    bot: env.BOT_USERNAME || "ObritTitansBot",
    channel: env.CHANNEL_USERNAME || "OrbitTitans_Intel",
    group: env.GROUP_USERNAME || "OrbitVault_web",
    site: (env.SITE_URL || "https://orbittitans-web.jazzfb645.workers.dev").replace(/\/$/, ""),
    admins: new Set(list(env.ADMIN_IDS).map(Number)),
    membersChat: env.MEMBERS_CHAT_ID || "", // private chat every paid tier joins
    councilChat: env.COUNCIL_CHAT_ID || "", // extra private chat for Council
  };
}

// The bot token secret. MY_BOT_TOKEN is the name used in Cloudflare;
// TELEGRAM_BOT_TOKEN still works as a fallback.
export const botToken = (env) => env.MY_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || "";

// Calls the Bot API. Returns the result, or null on failure (logged, never thrown),
// so one failed call never breaks the rest of an update.
export async function api(env, method, body = {}) {
  return (await apiDetailed(env, method, body)).result;
}

// Same call, but keeps the error description so callers can tell a confirmed
// "user not found" apart from an unknown failure worth retrying.
export async function apiDetailed(env, method, body = {}) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken(env)}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) console.warn(`tg ${method} failed`, data.error_code, data.description);
    return data.ok ? { result: data.result, description: "" } : { result: null, description: data.description || "" };
  } catch (err) {
    console.error(`tg ${method} error`, err);
    return { result: null, description: String(err?.message || err) };
  }
}

// D1 helpers. Without a DB binding the bot still runs, it just forgets.
export const db = {
  async first(env, sql, ...args) {
    return env.DB ? env.DB.prepare(sql).bind(...args).first() : null;
  },
  async all(env, sql, ...args) {
    return env.DB ? (await env.DB.prepare(sql).bind(...args).all()).results : [];
  },
  async run(env, sql, ...args) {
    return env.DB ? env.DB.prepare(sql).bind(...args).run() : { meta: { changes: 1 } };
  },
  async get(env, k) {
    return (await this.first(env, "SELECT v FROM kv WHERE k = ?", k))?.v ?? null;
  },
  async set(env, k, v) {
    return this.run(env, "INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));
  },
};

export const now = () => Math.floor(Date.now() / 1000);

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const mention = (u) => `<a href="tg://user?id=${u.id}">${esc(u.first_name || "Titan")}</a>`;

// Referral codes are the user id in base 36: short, stable, nothing to store.
export const refCode = (id) => Number(id).toString(36);
export const refId = (code) => (/^[0-9a-z]{1,12}$/.test(code) ? parseInt(code, 36) : null);

export const t = {
  me: (c, start) => `https://t.me/${c.bot}${start ? `?start=${start}` : ""}`,
  channel: (c, id) => `https://t.me/${c.channel}${id ? `/${id}` : ""}`,
  group: (c) => `https://t.me/${c.group}`,
  share: (url, text) => `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`,
  art: (c, name) => `${c.site}/assets/tg/${name}.jpg`,
};

export const kb = (...rows) => ({ inline_keyboard: rows.filter((r) => r && r.length) });
export const url = (text, href) => ({ text, url: href });
export const cb = (text, data) => ({ text, callback_data: data });

// Upserts the sender into users and returns the row.
export async function touchUser(env, u, extra = {}) {
  await db.run(
    env,
    `INSERT INTO users (id, username, first_name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name`,
    u.id, u.username || null, u.first_name || null, now(),
  );
  if (extra.inGroup) await db.run(env, "UPDATE users SET in_group_since = COALESCE(in_group_since, ?) WHERE id = ?", now(), u.id);
  return db.first(env, "SELECT * FROM users WHERE id = ?", u.id);
}

export async function isAdmin(env, c, userId) {
  if (c.admins.has(Number(userId))) return true;
  const claimed = await db.get(env, "admins");
  return claimed ? claimed.split(",").map(Number).includes(Number(userId)) : false;
}

export async function adminIds(env, c) {
  const claimed = (await db.get(env, "admins")) || "";
  return [...new Set([...c.admins, ...claimed.split(",").filter(Boolean).map(Number)])];
}

// Private paid chats: set in wrangler.jsonc, or linked from Telegram with /setmembers and /setcouncil.
export async function paidChats(env, c) {
  return {
    members: c.membersChat || (await db.get(env, "members_chat")) || "",
    council: c.councilChat || (await db.get(env, "council_chat")) || "",
  };
}

// The member's tier if their paid period (plus grace) has not ended, else null.
export const accessUntil = (row) => Number(row?.sub_until || 0) + Number(row?.bonus_days || 0) * 86400;
export const activeTier = (row) => (row?.tier && TIERS[row.tier] && accessUntil(row) + GRACE > now() ? row.tier : null);
export const REFERRAL_BONUS_DAYS = 7;
