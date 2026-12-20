// Bot /scan <address> [chain] — risk flags only, education only.
// Coordinator registers this in handlers.js + setup.js command lists.
import { api, esc, kb, url } from "./core.js";
import { NFA_SHORT, SITE } from "../web/layout.js";
import { CHAINS, detectChain, normalizeChain, runScan, ScanError } from "../web/scanner-core.js";

const LEVEL_LINE = {
  red: "🔴 <b>Serious risk flags found</b>",
  amber: "🟠 <b>Risk flags found</b>",
  grey: "⚪ <b>No major flags found — or not enough data</b>",
};
const MARK = { pass: "✓", fail: "✕", unknown: "?" };

// Only ever link to our own site; anything odd falls back to the default.
const safeSite = (site) => (/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(String(site || "")) ? site : SITE);

// HTML summary for Telegram (parse_mode HTML). Every external string is
// escaped; details come from scanner-core and contain no markup of their own.
export function formatScan(result, site = SITE) {
  const name = result.token?.name || result.token?.symbol || "Token";
  const symbol = result.token?.name && result.token?.symbol ? ` (${result.token.symbol})` : "";
  const head = [
    `♛ <b>Risk scan — ${esc(name)}${esc(symbol)}</b>`,
    `${esc(result.chainLabel || CHAINS[result.chain]?.label || result.chain)} · <code>${esc(result.address)}</code>`,
    "",
    // Low-data guard: many unknown checks must not read as clean.
    result.lowData && result.level === "grey"
      ? "⚪ <b>Not enough data — treat as unknown, not clean</b>"
      : (LEVEL_LINE[result.level] || LEVEL_LINE.grey) + (result.lowData ? " (low data)" : ""),
    esc(result.summary || ""),
    "",
  ];
  const tail = ["", `Full scanner: ${safeSite(site)}/scanner`, `<i>${esc(NFA_SHORT)}</i>`];
  // Drop whole check lines from the end if needed — never slice mid-tag/entity.
  const checkLines = (Array.isArray(result.checks) ? result.checks : [])
    .map((c) => `${MARK[c.status] || "?"} <b>${esc(c.label)}</b> — ${esc(c.detail)}`);
  while (checkLines.length && [...head, ...checkLines, ...tail].join("\n").length > 4096) checkLines.pop();
  return [...head, ...checkLines, ...tail].join("\n");
}

const USAGE =
  "Use: /scan &lt;contract address&gt; [chain]\n" +
  "Chains: ethereum, bnb, base, ton. A 0x… address defaults to Ethereum; add the chain for BNB/Base.\n" +
  "Example: /scan 0x0000000000000000000000000000000000000000 base\n" +
  `Risk flags only, never a safety verdict. <i>${esc(NFA_SHORT)}</i>`;

export async function scanCommand(env, c, m, arg) {
  const reply = (text, extra = {}) => api(env, "sendMessage", {
    chat_id: m.chat.id, text, parse_mode: "HTML",
    reply_to_message_id: m.message_id,
    link_preview_options: { is_disabled: true }, ...extra,
  });
  const tokens = String(arg || "").trim().split(/\s+/).filter(Boolean);
  // Accept "<address> [chain]" (documented) and "[chain] <address>" (forgiving).
  let address = null, chain = null;
  for (const token of tokens.slice(0, 2)) {
    if (!chain && normalizeChain(token)) chain = normalizeChain(token);
    else if (!address) address = token;
  }
  if (!address) return reply(USAGE);
  chain = chain || detectChain(address);
  if (!chain) return reply(`That does not look like an EVM (0x…) or TON address.\n\n${USAGE}`);

  try {
    const result = await runScan(env, { chain, address, userId: m.from?.id ?? null });
    return reply(formatScan(result, c?.site), {
      reply_markup: kb([url("Open the web scanner", `${safeSite(c?.site)}/scanner`)]),
    });
  } catch (err) {
    if (err instanceof ScanError && err.code === "invalid")
      return reply(`That address is not valid for ${esc(CHAINS[chain].label)}.\n\n${USAGE}`);
    if (err instanceof ScanError && err.code === "rate_limited")
      return reply(`⚪ ${esc(err.message)}\n\n<i>${esc(NFA_SHORT)}</i>`);
    if (err instanceof ScanError)
      return reply(`The data sources did not answer just now. Try again in a minute.\n\n<i>${esc(NFA_SHORT)}</i>`);
    console.error("scan command failed", err);
    return reply(`Something went wrong running that scan. Try again in a minute.\n\n<i>${esc(NFA_SHORT)}</i>`);
  }
}
