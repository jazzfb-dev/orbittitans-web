// The Orbit live chat: one Durable Object per space, using the WebSocket
// Hibernation API so idle rooms cost nothing. The Worker authenticates the
// person first (src/web/forum.js chatSocket) and passes who they are in the
// x-orbit-user header; this object never trusts anything the socket says
// about identity.
//
// Messages are plain text (the client renders with textContent), screened
// by the same scam rules as forum posts, rate limited per socket, and the
// last 200 are kept in the object's SQLite storage.
//
// Client -> server: {type:"say", text} | {type:"del", id} (team only)
// Server -> client: {type:"hello", me, history[], online} | {type:"msg", m}
//                   {type:"del", id} | {type:"online", n} | {type:"error", message}
import { LIMITS, RATE, hasLink, prescreen } from "./forum-core.js";

const HISTORY_SENT = 60;

// A plain class (no cloudflare:workers import) so the tests can load it in Node.
export class OrbitChat {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL, name TEXT NOT NULL,
      tier TEXT, team INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, at INTEGER NOT NULL)`);
    // Per-user send timestamps, so reconnecting cannot reset the rate limit.
    this.sql.exec("CREATE TABLE IF NOT EXISTS rate (uid INTEGER NOT NULL, at INTEGER NOT NULL)");
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
  }

  async fetch(request) {
    if (request.headers.get("upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    let me = null;
    try { me = JSON.parse(request.headers.get("x-orbit-user") || "null"); } catch { me = null; }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ me, connectedAt: Date.now() });
    const history = this.sql.exec("SELECT id, uid, name, tier, team, text, at FROM msgs ORDER BY id DESC LIMIT ?", HISTORY_SENT).toArray().reverse();
    server.send(JSON.stringify({ type: "hello", me: me ? { id: me.id, name: me.name, canPost: !!me.canPost, team: !!me.team } : null, history, online: this.ctx.getWebSockets().length }));
    this.broadcast({ type: "online", n: this.ctx.getWebSockets().length });
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(msg, except) {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch { /* closed */ }
    }
  }

  async webSocketMessage(ws, raw) {
    const att = ws.deserializeAttachment() || {};
    const me = att.me;
    const fail = (message) => ws.send(JSON.stringify({ type: "error", message }));
    if (typeof raw !== "string" || raw.length > 2000) return fail("That message is too long.");
    let msg;
    try { msg = JSON.parse(raw); } catch { return fail("Bad message."); }
    if (!me) return fail("Sign in with Telegram to chat.");
    // Identity/tier/mute are a snapshot from connect time: force a re-auth
    // hourly (the client reconnects by itself) so changes take effect.
    if (att.connectedAt && Date.now() - att.connectedAt > 3600_000) {
      fail("Reconnecting to refresh your sign-in.");
      try { ws.close(4001, "reauth"); } catch { /* already closed */ }
      return;
    }

    if (msg.type === "del") {
      if (!me.team) return fail("Team only.");
      const id = Number(msg.id);
      if (!Number.isSafeInteger(id) || id <= 0) return fail("Bad message.");
      this.sql.exec("DELETE FROM msgs WHERE id = ?", id);
      return this.broadcast({ type: "del", id });
    }
    if (msg.type !== "say") return;
    if (!me.canPost) return fail("You are muted for now. You can still read the chat.");
    const text = String(msg.text || "").replace(/\s+/g, " ").trim();
    if (!text) return;
    if (text.length > LIMITS.chatMax) return fail(`Messages are up to ${LIMITS.chatMax} characters.`);
    const why = prescreen(text, { isTeam: me.team });
    if (why) return fail(why);
    if (me.newMember && hasLink(text)) return fail("New accounts can post links after their first 24 hours.");

    const nowMs = Date.now();
    const [limit, windowSecs] = RATE.chat;
    this.sql.exec("DELETE FROM rate WHERE at < ?", nowMs - windowSecs * 1000);
    const recent = this.sql.exec("SELECT COUNT(*) AS n FROM rate WHERE uid = ?", me.id).one().n;
    if (recent >= limit) return fail("Slow down a little.");
    this.sql.exec("INSERT INTO rate (uid, at) VALUES (?, ?)", me.id, nowMs);

    const at = Math.floor(nowMs / 1000);
    const cur = this.sql.exec("INSERT INTO msgs (uid, name, tier, team, text, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id", me.id, me.name, me.tier || null, me.team ? 1 : 0, text, at);
    const id = cur.one().id;
    this.sql.exec("DELETE FROM msgs WHERE id <= ?", id - LIMITS.chatKeep);
    this.broadcast({ type: "msg", m: { id, uid: me.id, name: me.name, tier: me.tier || null, team: me.team ? 1 : 0, text, at } });
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch { /* already closed */ }
    this.broadcast({ type: "online", n: Math.max(0, this.ctx.getWebSockets().length - 1) }, ws);
  }

  async webSocketError(ws) {
    this.broadcast({ type: "online", n: Math.max(0, this.ctx.getWebSockets().length - 1) }, ws);
  }
}
