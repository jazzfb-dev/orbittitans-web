// The Orbit forum: pure rules shared by the HTTP layer, the live chat
// Durable Object and the tests. No I/O in here.

// rank: minimum rank to read and post (0 free, 1 Scout, 2 Pro, 3 Council, 99 team).
// readOnly: only the team can start threads (members can still reply).
export const SPACES = [
  { key: "start-here", name: "Start Here", icon: "♛", rank: 0, desc: "Say hello, read the house rules, find your way around.", teamThreads: true },
  { key: "daily-spark", name: "Daily Spark", icon: "⚡", rank: 0, desc: "Today's tip, lesson or quiz from the channel, talked through." },
  { key: "academy", name: "Academy Q&A", icon: "🎓", rank: 0, desc: "Questions on lessons, terms and how things work. No question is too basic." },
  { key: "safety", name: "Safety", icon: "🛡", rank: 0, desc: "Scams, phishing and wallet hygiene. Ask before you click." },
  { key: "research", name: "Research Talk", icon: "🔭", rank: 0, desc: "Projects, narratives and how to research them. Education, never calls." },
  { key: "wins-lessons", name: "Wins & Lessons", icon: "📈", rank: 0, desc: "What worked, what didn't, and what you learned. Honest posts only." },
  { key: "lounge", name: "Members Lounge", icon: "🌙", rank: 1, desc: "For Scout, Pro and Council members." },
  { key: "council", name: "Council", icon: "🏛", rank: 3, desc: "For Council members." },
];
export const SPACE = Object.fromEntries(SPACES.map((s) => [s.key, s]));

export const REACTIONS = [
  { key: "crown", emoji: "♛", label: "Crown" },
  { key: "fire", emoji: "🔥", label: "Fire" },
  { key: "insight", emoji: "💡", label: "Insight" },
  { key: "helpful", emoji: "✅", label: "Helpful" },
  { key: "thanks", emoji: "🙏", label: "Thanks" },
];
export const REACTION = Object.fromEntries(REACTIONS.map((r) => [r.key, r]));
// Reactions that count towards a profile's "helpful" score.
export const HELPFUL_KINDS = new Set(["insight", "helpful"]);
export const BEST_ANSWER_POINTS = 3;

export const LIMITS = {
  titleMin: 6, titleMax: 120,
  bodyMin: 2, bodyMax: 6000,
  chatMax: 500,
  tagsMax: 3, tagMax: 20,
  imageMaxBytes: 400 * 1024,
  newMemberSecs: 24 * 3600,
  reportsToHide: 3,
  chatKeep: 200,
};

export const RATE = {
  thread: [3, 3600],   // 3 new threads an hour
  post: [8, 60],       // 8 replies a minute
  react: [60, 60],
  report: [10, 3600],
  image: [10, 3600],
  chat: [6, 10],       // 6 chat messages per 10 seconds
};

export const canRead = (space, rank) => !!space && rank >= space.rank;
export const canStartThread = (space, rank) => canRead(space, rank) && (!space.teamThreads || rank >= 99);

// New-member limits apply for the first 24h of forum use to free accounts.
// Paid members and the team are trusted from day one.
export const isNewMember = (profile, rank, nowSecs) =>
  rank < 1 && (!profile || nowSecs - Number(profile.joined_at || 0) < LIMITS.newMemberSecs);

export function cleanTags(input) {
  const raw = Array.isArray(input) ? input : String(input || "").split(",");
  const out = [];
  for (const t of raw) {
    const tag = String(t).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, LIMITS.tagMax);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= LIMITS.tagsMax) break;
  }
  return out;
}

export const hasLink = (text) => /(https?:\/\/|www\.|t\.me\/|\b[a-z0-9-]+\.(com|io|xyz|org|net|app|finance|fi|gg|me|co|ly|link|site|online|top|club)\b)/i.test(String(text));

// Scam pre-screen. Returns null when the text is fine, else a reason the
// poster is shown. Deliberately strict: this is a beginner-friendly space and
// these patterns are how most Telegram crypto scams start.
const SCREENS = [
  { re: /\b0x[a-fA-F0-9]{40}\b/, why: "Wallet and contract addresses aren't allowed in posts. To check a token, use the Scanner at /scanner." },
  { re: /\b(EQ|UQ)[A-Za-z0-9_-]{46}\b/, why: "Wallet and contract addresses aren't allowed in posts. To check a token, use the Scanner at /scanner." },
  { re: /\b(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b/, why: "Wallet addresses aren't allowed in posts." },
  { re: /\b[1-9A-HJ-NP-Za-km-z]{43,44}\b/, why: "Wallet addresses aren't allowed in posts." },
  { re: /\b(seed|recovery|secret|mnemonic)\s+(phrase|words?)\b.*\b(send|share|enter|paste|verify|validate|sync)\b|\b(send|share|enter|paste|verify|validate|sync)\b.*\b(seed|recovery|secret|mnemonic)\s+(phrase|words?)\b/i, why: "Never share or ask for a seed phrase. Nobody legitimate will ever need it." },
  { re: /\bprivate\s+key\b.*\b(send|share|enter|paste|dm)\b|\b(send|share|enter|paste|dm)\b.*\bprivate\s+key\b/i, why: "Never share or ask for a private key." },
  { re: /\b(dm|pm|inbox|message|text|contact)\s+me\b|\bcheck\s+(your|ur)\s+(dm|dms|inbox)\b|\bwhats\s?app\b|\bsend\s+me\s+a\s+(dm|message)\b/i, why: "Keep help in public. \"DM me\" is how most scams start, so it isn't allowed here." },
  { re: /\b(presale|pre-sale|airdrop|whitelist|wl\s+spot|claim\s+(now|your|free)|free\s+(tokens?|coins?|nft|mint)|guaranteed\s+(profit|returns?)|100x|1000x|double\s+your)\b/i, linkOnly: true, why: "Presale, airdrop and \"claim\" links aren't allowed. Real projects don't need a forum post to find you." },
  { re: /\b(recovery\s+(service|expert|agent)|recover\s+(your|lost)\s+(funds|crypto|wallet)|hack(ed)?\s+back)\b/i, why: "Fund \"recovery\" offers are a known scam and aren't allowed." },
  { re: /\b(buy|sell)\s+(\$[a-z]{2,10}\b|now\b|this\s+(coin|token)\b)/i, why: "No buy or sell calls here. Education only: explain how something works, never tell people to buy it." },
];
const SEED_RUN = /\b(?:[a-z]{3,8}\s+){11,23}[a-z]{3,8}\b/; // 12 to 24 bare lowercase words in a row

export function prescreen(text, { isTeam = false } = {}) {
  const s = String(text || "");
  if (isTeam) return null;
  for (const rule of SCREENS) {
    if (rule.linkOnly && !hasLink(s)) continue;
    if (rule.re.test(s)) return rule.why;
  }
  // A line that is nothing but 12-24 short lowercase words looks like a seed phrase.
  for (const line of s.split(/\n/)) {
    const l = line.trim();
    if (SEED_RUN.test(l) && l.split(/\s+/).length >= 12 && /^[a-z\s]+$/.test(l)) {
      return "That looks like a seed phrase. Never post one anywhere. If you already did, move your funds to a new wallet now.";
    }
  }
  return null;
}

// Display names that pretend to be staff.
export function impersonates(name, isTeam) {
  if (isTeam) return false;
  return /\b(admin|support|moderator|mod|official|helpdesk|orbit\s*titans?|obrit\s*titans?)\b/i.test(String(name || ""));
}

// ---- Safe Markdown --------------------------------------------------------
// Escape everything first, then add a small allowlist of formatting.
// Links: http(s) only, rel="nofollow ugc noopener", opened in a new tab.

const escHtml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function safeHref(raw) {
  const href = raw.replace(/&amp;/g, "&");
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return escHtml(u.toString());
  } catch { return null; }
}

function inline(s) {
  // s is already escaped. Code spans first so their contents stay literal.
  const codes = [];
  s = s.replace(/`([^`\n]{1,200})`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]{1,500})\)/g, (m, text, href) => {
    const h = safeHref(href);
    return h ? `<a href="${h}" rel="nofollow ugc noopener" target="_blank">${text}</a>` : m;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]{2,500})/g, (m, pre, href) => {
    const h = safeHref(href);
    return h ? `${pre}<a href="${h}" rel="nofollow ugc noopener" target="_blank">${href}</a>` : m;
  });
  s = s.replace(/\*\*([^*\n]{1,300})\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\n]{1,300})\*(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^_\w])_([^_\n]{1,300})_(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~\n]{1,300})~~/g, "<del>$1</del>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return s;
}

export function renderMarkdown(src) {
  const lines = escHtml(String(src || "").replace(/\r\n?/g, "\n")).split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${buf.join("\n")}</code></pre>`);
      continue;
    }
    if (/^&gt;\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i])) buf.push(inline(lines[i++].replace(/^&gt;\s?/, "")));
      out.push(`<blockquote>${buf.join("<br>")}</blockquote>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) buf.push(`<li>${inline(lines[i++].replace(/^\s*[-*]\s+/, ""))}</li>`);
      out.push(`<ul>${buf.join("")}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) buf.push(`<li>${inline(lines[i++].replace(/^\s*\d+[.)]\s+/, ""))}</li>`);
      out.push(`<ol>${buf.join("")}</ol>`);
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) { out.push(`<p><strong>${inline(line.replace(/^#{1,3}\s+/, ""))}</strong></p>`); i++; continue; }
    if (!line.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(```|&gt;|\s*[-*]\s+|\s*\d+[.)]\s+|#{1,3}\s)/.test(lines[i])) buf.push(inline(lines[i++]));
    out.push(`<p>${buf.join("<br>")}</p>`);
  }
  return out.join("\n");
}

// Plain-text excerpt for previews, search results and share cards.
export const excerpt = (src, n = 180) => {
  const s = String(src || "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`>#~\[\]]/g, "").replace(/\(https?:\/\/[^)]+\)/g, "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};

// FTS5 query from user input: words only, each as a prefix, ANDed.
export function ftsQuery(q) {
  const words = String(q || "").toLowerCase().match(/[\p{L}\p{N}]{2,30}/gu) || [];
  return words.slice(0, 6).map((w) => `"${w}"*`).join(" ");
}
