// Shared harness for bot tests: mocked Telegram (records calls), D1 on node:sqlite
// with every migration applied, and helpers to send updates and run the clock.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";

export const SECRET = "s3cret-value";

export function d1() {
  const sql = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) sql.exec(readFileSync(new URL(f, dir), "utf8"));
  return {
    raw: sql,
    prepare(q) {
      let args = [];
      const st = sql.prepare(q);
      return {
        bind(...a) { args = a; return this; },
        first() { return st.get(...args) ?? null; },
        all() { return { results: st.all(...args) }; },
        run() { const r = st.run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
      };
    },
  };
}

// h.calls: every Telegram call. h.responders[method] = (body) => result overrides the default.
// h.http[hostSubstring] = (url) => json for non-Telegram fetches (e.g. price APIs).
export function harness() {
  const h = { calls: [], waits: [], responders: {}, http: {}, msgId: 100 };
  h.ctx = { waitUntil: (p) => h.waits.push(p) };
  h.env = { DB: d1(), MY_BOT_TOKEN: "t", TELEGRAM_WEBHOOK_SECRET: SECRET, ADMIN_IDS: "1", SITE_URL: "https://x.dev" };
  globalThis.fetch = async (u, init = {}) => {
    const s = String(u);
    if (!s.startsWith("https://api.telegram.org/")) {
      const key = Object.keys(h.http).find((k) => s.includes(k));
      if (!key) throw new Error(`unexpected fetch ${s}`);
      return new Response(JSON.stringify(await h.http[key](s)));
    }
    const method = s.split("/").pop();
    const body = JSON.parse(init.body || "{}");
    h.calls.push({ method, body });
    for (const k of ["text", "caption"]) {
      if (body.parse_mode === "HTML" && body[k]) {
        const stripped = body[k].replace(/<\/?(b|i|u|s|code|pre|a|blockquote)( [^>]*)?>/g, "").replace(/&(lt|gt|amp|quot);/g, "");
        assert.ok(!/[<>]/.test(stripped) && !/&/.test(stripped), `bad HTML in ${method}: ${body[k]}`);
      }
    }
    if (body.text) assert.ok(body.text.length <= 4096, `text too long in ${method}`);
    if (body.caption) assert.ok(body.caption.length <= 1024, `caption too long in ${method}`);
    if (body.callback_data) assert.ok(Buffer.byteLength(body.callback_data) <= 64);
    for (const row of body.reply_markup?.inline_keyboard || []) for (const b of row) if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64, `callback_data too long: ${b.callback_data}`);
    const result = h.responders[method] ? h.responders[method](body)
      : method === "createInvoiceLink" ? "https://t.me/$invoice"
      : method === "createChatInviteLink" ? { invite_link: "https://t.me/+abc" }
      : method.startsWith("send") ? { message_id: ++h.msgId, chat: { id: body.chat_id } } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  };
  h.find = (m) => h.calls.filter((c) => c.method === m);
  h.last = (m) => h.find(m).at(-1)?.body;
  h.reset = () => { h.calls.length = 0; };
  h.hook = async (update) => {
    const res = await worker.fetch(new Request("https://x.dev/api/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET }, body: JSON.stringify(update) }), h.env, h.ctx);
    await Promise.all(h.waits);
    return res;
  };
  h.dm = (from, text) => h.hook({ message: { message_id: 1, from, chat: { id: from.id, type: "private" }, text } });
  h.tap = (from, data, message = { message_id: 5, chat: { id: from.id }, text: "x" }) => h.hook({ callback_query: { id: "cq", from, data, message } });
  h.runHours = async (fromUtc, hours) => {
    for (let i = 0; i < hours; i++) {
      await worker.scheduled({ cron: "0 * * * *", scheduledTime: fromUtc + i * 3600000 }, h.env, h.ctx);
      await Promise.all(h.waits);
    }
  };
  // Makes a user an active member of a tier.
  h.member = (id, tier, name = "Mem") => h.env.DB.prepare("INSERT OR REPLACE INTO users (id, first_name, tier, sub_until, created_at) VALUES (?, ?, ?, ?, 1)").bind(id, name, tier, Math.floor(Date.now() / 1000) + 20 * 86400).run();
  return h;
}

export const user = (id, name = "Ada") => ({ id, is_bot: false, first_name: name });
