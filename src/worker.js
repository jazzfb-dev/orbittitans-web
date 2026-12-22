// Cloudflare Worker entry. Static files in /public are served by Workers
// Static Assets; only /api/* reaches this code (see run_worker_first).
//
//   /api/health            health check
//   /api/telegram          Telegram webhook (verified by secret header)
//   /api/telegram/setup    sets webhook, commands and descriptions (needs ?key=)
//   /orbit, /api/orbit/*   The Orbit community forum (src/web/forum.js)
//   scheduled()            hourly; posts by the UK-time timetable in src/bot/content.js
import { botToken, config } from "./bot/core.js";
import { handleUpdate } from "./bot/handlers.js";
import { runHour } from "./bot/scheduler.js";
import { setup } from "./bot/setup.js";
import { handle as learnHandle } from "./web/learn.js";
import { handle as safetyHandle } from "./web/safety.js";
import { handle as watchHandle } from "./web/watch.js";
import { handle as membersHandle } from "./web/members.js";
import { handle as forumHandle } from "./web/forum.js";

export { OrbitChat } from "./web/forum-chat.js";

function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a || ""));
  const y = new TextEncoder().encode(String(b || ""));
  if (x.length !== y.length || x.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]; // constant time
  return diff === 0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      // last_drops lets the daily check verify scheduled Worker drops landed
      // (slot/kind/message_id from the posts table) without relying on the
      // Telegram public preview, which bots cannot read for other bots.
      let lastDrops = null;
      try {
        if (env.DB) {
          const rows = (await env.DB.prepare(
            "SELECT slot, kind, message_id, created_at FROM posts WHERE message_id IS NOT NULL AND slot NOT LIKE 'draft:%' ORDER BY created_at DESC LIMIT 8"
          ).all()).results;
          lastDrops = rows.map((r) => ({ slot: r.slot, kind: r.kind, message_id: r.message_id, at: new Date(r.created_at * 1000).toISOString() }));
        }
      } catch { lastDrops = null; }
      return Response.json({ ok: true, service: "orbittitans-web", bot: !!botToken(env), webhook_secret: !!env.TELEGRAM_WEBHOOK_SECRET, db: !!env.DB, time: new Date().toISOString(), last_drops: lastDrops });
    }

    if (url.pathname === "/api/telegram" && request.method === "POST") {
      if (!botToken(env) || !safeEqual(request.headers.get("x-telegram-bot-api-secret-token"), env.TELEGRAM_WEBHOOK_SECRET)) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json().catch(() => null);
      if (!update) return new Response("ok");
      // Payments are handled before answering, so a failure returns 500 and Telegram retries.
      if (update.message?.successful_payment) {
        try {
          await handleUpdate(update, env, config(env));
        } catch (err) {
          console.error("payment update failed", err);
          return new Response("retry", { status: 500 });
        }
        return new Response("ok");
      }
      // Everything else: answer Telegram at once and keep working in the background.
      ctx.waitUntil(handleUpdate(update, env, config(env)).catch((err) => console.error("update failed", err)));
      return new Response("ok");
    }

    if (url.pathname === "/api/telegram/setup") {
      if (!botToken(env) || !safeEqual(url.searchParams.get("key"), env.TELEGRAM_WEBHOOK_SECRET)) {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      return Response.json(await setup(env, config(env), url.origin));
    }

    // Website utilities (academy, scanner, watch, members...). Each module
    // returns null for paths it does not own.
    for (const handle of [safetyHandle, learnHandle, watchHandle, membersHandle, forumHandle]) {
      const res = await handle(request, env, config(env), url);
      if (res) return res;
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    if (!botToken(env) || !env.TELEGRAM_WEBHOOK_SECRET) return; // not set up yet
    const c = config(env);
    // One hourly trigger; the timetable in src/bot/content.js picks what runs (UK time).
    ctx.waitUntil(runHour(env, c, new Date(event.scheduledTime)).then((r) => console.log("scheduled", r)));
  },
};
