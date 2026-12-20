// Cloudflare Worker entry. Static files in /public are served by Workers
// Static Assets; only /api/* reaches this code (see run_worker_first).
//
//   /api/health            health check
//   /api/telegram          Telegram webhook (verified by secret header)
//   /api/telegram/setup    sets webhook, commands and descriptions (needs ?key=)
//   scheduled()            daily channel and Vault posts (see wrangler.jsonc triggers)
import { botToken, config } from "./bot/core.js";
import { handleUpdate } from "./bot/handlers.js";
import { expireMembers, runChannel, runGroup } from "./bot/scheduler.js";
import { setup } from "./bot/setup.js";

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
      return Response.json({ ok: true, service: "orbittitans-web", bot: !!botToken(env), webhook_secret: !!env.TELEGRAM_WEBHOOK_SECRET, db: !!env.DB, time: new Date().toISOString() });
    }

    if (url.pathname === "/api/telegram" && request.method === "POST") {
      if (!botToken(env) || !safeEqual(request.headers.get("x-telegram-bot-api-secret-token"), env.TELEGRAM_WEBHOOK_SECRET)) {
        return new Response("forbidden", { status: 403 });
      }
      const update = await request.json().catch(() => null);
      // Answer Telegram at once and keep working in the background.
      if (update) ctx.waitUntil(handleUpdate(update, env, config(env)).catch((err) => console.error("update failed", err)));
      return new Response("ok");
    }

    if (url.pathname === "/api/telegram/setup") {
      if (!botToken(env) || !safeEqual(url.searchParams.get("key"), env.TELEGRAM_WEBHOOK_SECRET)) {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      return Response.json(await setup(env, config(env), url.origin));
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    if (!botToken(env) || !env.TELEGRAM_WEBHOOK_SECRET) return; // not set up yet
    const c = config(env);
    const when = new Date(event.scheduledTime);
    if (event.cron === "0 18 * * *") {
      ctx.waitUntil(runGroup(env, c, when).then((r) => console.log("vault post", r)));
    } else {
      ctx.waitUntil(Promise.all([
        runChannel(env, c, when).then((r) => console.log("channel post", r)),
        expireMembers(env, c).then((n) => console.log("expired members", n)),
      ]));
    }
  },
};
