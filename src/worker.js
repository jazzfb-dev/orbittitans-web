// Cloudflare Worker entry. Static files in /public are served by Workers
// Static Assets; only /api/* reaches this code (see run_worker_first).
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "obrittitans-web", time: new Date().toISOString() });
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    return env.ASSETS.fetch(request);
  },
};
