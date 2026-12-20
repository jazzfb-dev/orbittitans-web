// Web member layer (Phase 4): the Telegram Mini App member page, the
// Research Archive, and their JSON APIs. Built on the bot-side premium data
// (users, academy_progress, research_notes) — no bot feature is duplicated.
//
// Sign-in is Telegram Mini App initData, verified server-side on every API
// call by memberFromRequest (src/web/auth.js). The client is never trusted:
// tier gating happens here, from the database row, on every request.
// Opened outside Telegram there is no initData, the pages explain how to
// open them from the bot, and the APIs answer 401.
//
// Coordinator wiring (not done here): route GET /member, /archive,
// /api/me, /api/archive to handle(); allow https://telegram.org in the CSP
// script-src (the pages load telegram-web-app.js below) and let Telegram
// frame these two pages (frame-ancestors / X-Frame-Options), or the Mini
// App will render blank inside Telegram.
import { memberFromRequest } from "./auth.js";
import { page, json, safeAll, safeFirst, esc, DISCLAIMER, NFA_SHORT } from "./layout.js";
import { accessUntil, config, isAdmin, refCode, REFERRAL_BONUS_DAYS, t, TIERS } from "../bot/core.js";
import academy from "../bot/premium/academy.js";

const ACADEMY_TOTAL = academy.TRACKS.reduce((n, track) => n + track.lessons.length, 0);
const ARCHIVE_LIMIT = 50;
const BODY_CAP = 12000; // bound one archive payload; longer notes are flagged truncated
const QUERY_MAX = 80;

// Bot username comes from env config; only ever interpolate a sane one.
const botName = (c) => (/^[A-Za-z0-9_]{5,32}$/.test(c?.bot || "") ? c.bot : "ObritTitansBot");

// Same referral link the bot's /invite view builds (handlers.js inviteView):
// https://t.me/<bot>?start=ref_<base36 user id>.
export const referralLink = (c, userId) => t.me({ bot: botName(c) }, `ref_${refCode(userId)}`);

// Escape a search term for a parameterised LIKE ... ESCAPE '\' pattern, so
// % and _ in the query match literally instead of acting as wildcards.
export const escapeLike = (s) => String(s).replace(/[\\%_]/g, (ch) => `\\${ch}`);

// Tier keys a rank may read, lowest first. Rank 0 (free) reads nothing.
export const tiersForRank = (rank) =>
  Object.entries(TIERS).filter(([, tier]) => tier.rank <= rank).map(([key]) => key);

// Pure archive visibility rule, applied in SQL and again here as
// defence-in-depth: notes and *posted* briefs only (a queued brief with
// posted_at NULL must never leak before its Monday slot), and only rows
// whose minimum tier the member's rank meets.
export function visibleNotes(rows, rank) {
  return (rows || []).filter((r) =>
    (r.kind === "note" || (r.kind === "brief" && r.posted_at != null)) &&
    TIERS[r.tier] && TIERS[r.tier].rank <= rank);
}

const iso = (secs) => (secs ? new Date(secs * 1000).toISOString() : null);

// Resolves the caller plus the admin flag. Admins get rank 99 here exactly
// as in the bot premium router (kit.js context), so the team can read the
// archive without holding a paid tier.
async function caller(request, env, c) {
  const member = await memberFromRequest(request, env);
  if (!member) return null;
  const admin = await isAdmin(env, c, member.user.id).catch(() => false);
  return { ...member, admin, rank: admin ? 99 : member.rank };
}

const unauthorized = () => json({
  error: "unauthorized",
  message: "Sign-in could not be verified. Open this page from the OrbitTitans bot in Telegram (Mini App button) and try again.",
}, 401);

async function apiMe(request, env, c) {
  const m = await caller(request, env, c);
  if (!m) return unauthorized();
  const id = m.user.id;
  const [invited, joined, progress] = await Promise.all([
    safeFirst(env, "SELECT COUNT(*) AS n FROM users WHERE referred_by = ?", id),
    safeFirst(env, "SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN payments p ON p.user_id = u.id WHERE u.referred_by = ?", id),
    safeFirst(env, "SELECT COUNT(*) AS n FROM academy_progress WHERE user_id = ?", id),
  ]);
  const until = m.row?.sub_until ? accessUntil(m.row) : null;
  const unlimitedScans = m.admin || m.rank >= TIERS.pro.rank;
  return json({
    ok: true,
    user: {
      id,
      firstName: m.user.first_name || m.row?.first_name || null,
      username: m.user.username || m.row?.username || null,
    },
    isAdmin: m.admin,
    member: m.rank >= 1,
    tier: m.tier,
    tierName: m.tier ? TIERS[m.tier].name : null,
    rank: m.admin ? 99 : m.rank,
    accessUntil: until,
    accessUntilIso: iso(until),
    bonusDays: Number(m.row?.bonus_days || 0),
    referral: {
      code: refCode(id),
      link: referralLink(c, id),
      invited: Number(invited?.n || 0),
      joined: Number(joined?.n || 0),
      bonusDaysEach: REFERRAL_BONUS_DAYS,
    },
    academy: { completed: Number(progress?.n || 0), total: ACADEMY_TOTAL },
    scan: {
      unlimited: unlimitedScans,
      dailyLimit: unlimitedScans ? null : 3,
      note: unlimitedScans
        ? "Unlimited scans with Pro and above."
        : "Free accounts get 3 scans a day. Pro and above is unlimited.",
    },
    nfa: NFA_SHORT,
  });
}

async function apiArchive(request, env, c, url) {
  const m = await caller(request, env, c);
  if (!m) return unauthorized();
  if (m.rank < 1) {
    return json({
      error: "members_only",
      message: "The Research Archive is for members. Scout and above can read the weekly briefings; Pro and above also get the research desk notes.",
      nfa: NFA_SHORT,
    }, 403);
  }
  const kindParam = url.searchParams.get("kind") || "";
  const kind = kindParam === "note" || kindParam === "brief" ? kindParam : null;
  const q = (url.searchParams.get("q") || "").trim().slice(0, QUERY_MAX);
  const tiers = tiersForRank(m.rank);

  const where = [
    "(kind = 'note' OR (kind = 'brief' AND posted_at IS NOT NULL))",
    `tier IN (${tiers.map(() => "?").join(",")})`,
  ];
  const args = [...tiers];
  if (kind) { where.push("kind = ?"); args.push(kind); }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
    args.push(like, like);
  }
  const rows = await safeAll(env,
    `SELECT id, kind, title, body, tier, created_at, posted_at FROM research_notes
     WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ${ARCHIVE_LIMIT}`,
    ...args);
  const notes = visibleNotes(rows, m.rank).map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: String(r.body || "").slice(0, BODY_CAP),
    truncated: String(r.body || "").length > BODY_CAP,
    tier: r.tier,
    tierName: TIERS[r.tier].name,
    createdAt: r.created_at,
    createdAtIso: iso(r.created_at),
  }));
  return json({ ok: true, count: notes.length, notes, nfa: NFA_SHORT, disclaimer: DISCLAIMER });
}

// Both pages are static shells: no personal data is rendered server-side,
// member.js fills them in from the APIs. The Telegram WebApp script must
// load before /member.js; the coordinator adds https://telegram.org to
// the CSP script-src.
const scripts = `<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script src="/member.js" defer></script>`;

function memberPage(c) {
  const bot = botName(c);
  const body = `
  <p class="eyebrow">♛ Members</p>
  <h1>Your orbit</h1>
  <p id="member-status" role="status">Checking your sign-in…</p>

  <div id="member-signed-out" class="notice" hidden>
    <p><strong>Open this from Telegram.</strong> This page signs you in with
    your Telegram account, so it only works inside the OrbitTitans bot:
    open <a href="https://t.me/${esc(bot)}" target="_blank" rel="noopener">@${esc(bot)}</a>
    and tap the Mini App / menu button. No password, nothing to type.</p>
  </div>

  <section id="member-card" class="card" hidden>
    <h2 id="member-name">Member</h2>
    <p><span id="member-tier" class="badge badge--grey">Free</span></p>
    <p id="member-access"></p>
    <p id="member-bonus"></p>
    <p id="member-academy"></p>
    <p id="member-scan"></p>
  </section>

  <section id="member-referral" class="card" hidden>
    <h2>Bring a Titan</h2>
    <p>Every friend who becomes a member through your link gives you
    <strong>+7 days</strong> of membership access, and the days stack.</p>
    <p class="mono-addr" id="member-referral-link"></p>
    <p>
      <button type="button" class="btn btn--lime btn--sm" id="member-copy">Copy my invite link</button>
      <span id="member-copy-state" role="status"></span>
    </p>
    <p id="member-invites"></p>
  </section>

  <section class="card">
    <h2>Research Archive</h2>
    <p>Weekly members briefings for Scout and above, research desk notes
    for Pro and above. Education and research only.</p>
    <p><a class="btn btn--ghost btn--sm" href="/archive">Open the archive</a></p>
  </section>

  <p class="disclaimer">${esc(NFA_SHORT)}</p>
${scripts}`;
  return page({
    title: "Member",
    desc: "Your OrbitTitans membership, invite link and academy progress. Opens inside Telegram.",
    path: "/member",
    frameAncestors: "'self' https://web.telegram.org https://*.telegram.org",
    body,
  });
}

function archivePage(c) {
  const bot = botName(c);
  const body = `
  <p class="eyebrow">♛ Members</p>
  <h1>Research Archive</h1>
  <p>Weekly briefings and research desk notes, newest first. What you can
  read follows your membership tier.</p>
  <p id="archive-status" role="status">Checking your sign-in…</p>

  <div id="archive-signed-out" class="notice" hidden>
    <p><strong>Open this from Telegram.</strong> The archive is for members
    and signs you in with your Telegram account: open
    <a href="https://t.me/${esc(bot)}" target="_blank" rel="noopener">@${esc(bot)}</a>
    and tap the Mini App / menu button, then come back here.</p>
  </div>

  <form class="tool" id="archive-filters" hidden>
    <input type="search" id="archive-q" placeholder="Search title or text" maxlength="${QUERY_MAX}" aria-label="Search the archive" />
    <select id="archive-kind" aria-label="Type">
      <option value="">Briefings and notes</option>
      <option value="brief">Weekly briefings</option>
      <option value="note">Research desk notes</option>
    </select>
    <select id="archive-when" aria-label="Date">
      <option value="0">All dates</option>
      <option value="30">Last 30 days</option>
      <option value="90">Last 90 days</option>
      <option value="365">Last year</option>
    </select>
    <button type="submit" class="btn btn--lime btn--sm">Search</button>
  </form>

  <div id="archive-list"></div>

  <p class="disclaimer">${esc(DISCLAIMER)}</p>
${scripts}`;
  return page({
    title: "Research Archive",
    desc: "OrbitTitans members research archive: weekly briefings and research desk notes. Education only, not financial advice.",
    path: "/archive",
    frameAncestors: "'self' https://web.telegram.org https://*.telegram.org",
    body,
  });
}

// Returns a Response for the member routes, or null for anything else so
// the coordinator's router can fall through.
export async function handle(request, env, c, url) {
  const path = url.pathname;
  if (path !== "/member" && path !== "/archive" && path !== "/api/me" && path !== "/api/archive") return null;
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const cfg = c || config(env);
  if (path === "/member") return memberPage(cfg);
  if (path === "/archive") return archivePage(cfg);
  if (path === "/api/me") return apiMe(request, env, cfg);
  return apiArchive(request, env, cfg, url);
}
