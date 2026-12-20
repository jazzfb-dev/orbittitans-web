// Titan Academy: three tracks of short lessons, each with a one-question check.
// Callback data: ac:home | ac:t:<track> | ac:l:<lesson> | ac:a:<lesson>:<option>
import { answer, api, cb, db, edit, esc, has, kb, need, now, say, url } from "./kit.js";

// Share link is built from the configured bot username (ctx.c.bot), never hardcoded.
const NFA = "<i>Education only. Not financial advice.</i>";

// Lesson bodies are trusted, hand-written Telegram HTML (no raw & or <).
// ok = index of the correct option.
const TRACKS = [
  {
    key: "f", name: "Foundations", icon: "📘", tier: "scout",
    lessons: [
      {
        id: "f1", title: "What a blockchain is",
        body: `A blockchain is a shared record of transactions that thousands of computers keep in sync. Nobody owns the master copy, so nobody can quietly edit it.

• Transactions are grouped into <b>blocks</b>, and each block points to the one before it, forming a chain.
• <b>Validators</b> (or miners) check the rules and agree on the next block.
• Once a block is buried under newer ones, changing it would mean redoing the work of most of the network. That is why history is so hard to rewrite.

The trade-off: there is no customer service desk. If you send funds to the wrong address, the network will not reverse it.`,
        q: "Why is old blockchain history so hard to change?",
        opts: ["An admin locks it each night", "Many independent computers would all have to agree", "It is stored on one very secure server"],
        ok: 1, why: "Security comes from many independent participants agreeing, not from a single gatekeeper.",
      },
      {
        id: "f2", title: "Wallets and keys",
        body: `A wallet does not hold coins. Your coins live on the blockchain; the wallet holds the <b>keys</b> that prove they are yours.

• <b>Public address</b>: like an account number. Safe to share so people can pay you.
• <b>Private key / seed phrase</b>: like the master password to everything. Never share it.
• <b>Custodial</b> wallets (exchanges) hold keys for you: convenient, but you rely on them.
• <b>Self-custody</b> wallets give you full control, and full responsibility.

Whoever has the seed phrase has the money. Lose it and nobody can recover it for you.`,
        q: "Which one is safe to share with someone paying you?",
        opts: ["Your seed phrase", "Your private key", "Your public address"],
        ok: 2, why: "The public address only receives funds. Seed phrases and private keys give full control.",
      },
      {
        id: "f3", title: "Buying safely",
        body: `Your first purchase sets your habits, so keep it boring.

• Use a <b>well-known, regulated exchange</b> in your country. Type the address yourself rather than clicking ads.
• Turn on <b>app-based 2FA</b> before you deposit anything.
• Start with a <b>small test amount</b> and learn how deposits, trades and withdrawals work.
• Prefer simple <b>spot buys</b>. Leverage and futures can wipe out a balance fast.
• When sending to a wallet, double-check the <b>network</b> and the first and last characters of the address.

If anyone promises guaranteed returns, walk away.`,
        q: "What is the smartest way to do your first withdrawal to a wallet?",
        opts: ["Send everything at once to save fees", "Send a small test amount first", "Ask a helpful stranger in DMs to do it"],
        ok: 1, why: "A small test confirms the address and network are right before you move anything meaningful.",
      },
      {
        id: "f4", title: "Stablecoins",
        body: `Stablecoins are tokens designed to track a currency, usually the US dollar. They are the main way people park value or move it between apps without leaving crypto.

• <b>Fiat-backed</b> (e.g. USDC, USDT): an issuer holds cash and bonds in reserve.
• <b>Crypto-backed</b> (e.g. DAI): over-collateralised with other crypto locked in smart contracts.
• <b>Algorithmic</b>: rely on incentives and code. Some have collapsed, the best known being UST in 2022.

Stable does not mean risk-free. Check who issues it, what backs it and whether reserves are audited.`,
        q: "What keeps a fiat-backed stablecoin near one dollar?",
        opts: ["Reserves of cash and bonds held by the issuer", "A government guarantee on every token", "Nothing, it floats freely"],
        ok: 0, why: "Fiat-backed coins rely on the issuer's reserves, which is why transparency and audits matter.",
      },
      {
        id: "f5", title: "Reading a token",
        body: `Price alone tells you very little. Look at the numbers behind it.

• <b>Circulating supply</b>: tokens trading today.
• <b>Total / max supply</b>: everything that exists or ever will.
• <b>Market cap</b> = price × circulating supply. The value of what trades now.
• <b>FDV</b> (fully diluted value) = price × max supply. The value if every token were out.

A big gap between market cap and FDV means many tokens are still to be unlocked, which can add selling pressure. Check the <b>unlock schedule</b> and who holds the largest wallets.`,
        q: "A token has a small market cap but a huge FDV. What does that suggest?",
        opts: ["It can never go down", "Many tokens are still to be released", "The team has burned most of the supply"],
        ok: 1, why: "FDV counts all future tokens, so a big gap means lots of supply is still to come.",
      },
      {
        id: "f6", title: "Building a plan",
        body: `A written plan protects you from your own emotions on volatile days.

• <b>Why</b> are you here? Learning, long-term saving or active trading each need different rules.
• <b>How much</b>: only money you could lose without it hurting your life.
• <b>How</b>: many people use regular small buys (dollar-cost averaging) instead of trying to time tops and bottoms.
• <b>When to act</b>: decide in advance what would make you take profit or step back.
• <b>Review</b> monthly, not every hour.

Keep records for tax, and never invest because of hype in a chat.`,
        q: "What is dollar-cost averaging?",
        opts: ["Buying only at the exact bottom", "Putting everything in at once with leverage", "Buying a fixed amount at regular intervals"],
        ok: 2, why: "Regular fixed buys smooth out your average price and remove the pressure to time the market.",
      },
    ],
  },
  {
    key: "d", name: "DeFi", icon: "🧪", tier: "pro",
    lessons: [
      {
        id: "d1", title: "DEXs and AMMs",
        body: `A decentralised exchange (DEX) lets you swap tokens straight from your wallet, with no account and no middleman holding your funds.

Most DEXs use an <b>automated market maker</b> (AMM). Instead of an order book, a smart contract holds a pool of two tokens and sets the price from their ratio.

• Buying a token removes it from the pool, so its price rises.
• Big trades in small pools move the price a lot. That gap is <b>slippage</b>.
• Set a sensible slippage limit and check you have the real token contract, as anyone can create a lookalike.`,
        q: "How does a typical AMM set the price?",
        opts: ["From the ratio of tokens in its pool", "From a manager who updates it daily", "From the price on the biggest exchange only"],
        ok: 0, why: "AMMs price assets from the pool's balance, which shifts with every trade.",
      },
      {
        id: "d2", title: "Liquidity pools and impermanent loss",
        body: `Liquidity providers (LPs) deposit two tokens into a pool and earn a share of trading fees.

The catch is <b>impermanent loss</b>. When one token's price moves a lot against the other, the pool rebalances, and you end up with more of the weaker token. Compared with simply holding both, you can be worse off.

• The bigger the price move, the bigger the loss.
• It becomes permanent when you withdraw.
• Fees can offset it, but not always.

Pools of two similar assets (e.g. two stablecoins) have lower impermanent loss, but still carry smart contract risk.`,
        q: "When is impermanent loss largest?",
        opts: ["When both prices stay flat", "When one token's price moves a lot relative to the other", "When trading fees are high"],
        ok: 1, why: "It grows as the two prices diverge; flat prices mean almost no impermanent loss.",
      },
      {
        id: "d3", title: "Lending and liquidation",
        body: `DeFi lending apps let you deposit crypto as <b>collateral</b> and borrow against it.

• Loans are <b>over-collateralised</b>: you might lock 1,000 dollars of ETH to borrow 500 dollars of stablecoins.
• Your <b>health factor</b> tracks how safe the loan is.
• If collateral value falls too far, the protocol <b>liquidates</b> part of it to repay the loan, usually with a penalty.

Liquidations happen automatically and fast, often during sharp market drops. Borrow well below the limit and keep an eye on your position.`,
        q: "What triggers a liquidation?",
        opts: ["Repaying the loan early", "Your collateral value dropping below the required level", "Logging out of the app"],
        ok: 1, why: "When collateral no longer covers the loan safely, the protocol sells some of it automatically.",
      },
      {
        id: "d4", title: "Yield and where it comes from",
        body: `Every yield is paid by someone. Before chasing a high number, ask <b>who is paying and why</b>.

Real sources of yield:
• <b>Trading fees</b> paid to liquidity providers.
• <b>Interest</b> paid by borrowers.
• <b>Staking rewards</b> for helping secure a network.

Less durable sources:
• <b>Token emissions</b>: new tokens printed to attract deposits. If the token's price falls, the yield shrinks.

If you cannot explain where the return comes from, the return may be you. Very high, fixed yields are a classic warning sign.`,
        q: "A farm pays 900% APY mostly in its own new token. What is the main risk?",
        opts: ["None, the rate is fixed", "Emissions can push the token's price down", "The yield is backed by government bonds"],
        ok: 1, why: "Yield paid in freshly minted tokens often loses value as those tokens are sold.",
      },
      {
        id: "d5", title: "Stablecoin risks",
        body: `Stablecoins are central to DeFi, so their weaknesses matter.

• <b>Depeg risk</b>: the price can slip below one dollar if confidence or reserves wobble.
• <b>Issuer risk</b>: fiat-backed coins depend on a company, its banks and its regulators. Issuers can also freeze addresses.
• <b>Collateral risk</b>: crypto-backed coins can struggle if their collateral crashes fast.
• <b>Design risk</b>: algorithmic coins can spiral, as UST did in 2022.

Spreading across more than one well-established stablecoin and reading their reserve reports reduces single-point risk.`,
        q: "What does it mean when a stablecoin depegs?",
        opts: ["It trades meaningfully away from its target price", "It switches to a new blockchain", "It pays a bonus to holders"],
        ok: 0, why: "A depeg means the coin has lost its target value, often due to doubts about backing.",
      },
      {
        id: "d6", title: "Bridges and layer 2s",
        body: `<b>Layer 2s</b> (L2s) such as rollups process transactions off the main chain, then post proofs or data back to it. You get lower fees while leaning on the main chain's security.

<b>Bridges</b> move tokens between chains. Usually they lock tokens on one side and issue a wrapped version on the other.

• Bridges hold huge pools of locked funds, making them a top target. Several hacks have cost hundreds of millions.
• Prefer official or long-established bridges and type the address yourself.
• Withdrawals from some rollups back to the main chain can take days.`,
        q: "Why are bridges a frequent hacking target?",
        opts: ["They are always run by one person", "They hold large amounts of locked funds", "They have no smart contracts"],
        ok: 1, why: "Large pools of locked assets make bridges very attractive to attackers.",
      },
    ],
  },
  {
    key: "s", name: "Security", icon: "🛡", tier: "pro",
    lessons: [
      {
        id: "s1", title: "Seed phrase hygiene",
        body: `Your seed phrase (12 or 24 words) <b>is</b> your wallet. Treat it like the keys to your house, car and bank in one.

• Write it on paper or stamp it in metal. Store it somewhere safe from fire and water.
• <b>Never</b> type it into a website, photo it, email it or save it in notes or cloud storage.
• Consider a second copy in a separate secure place.
• No real support team, wallet or airdrop will ever ask for it.

If someone has seen your phrase, move your funds to a fresh wallet straight away.`,
        q: "A wallet app asks you to enter your seed phrase to claim an airdrop. What do you do?",
        opts: ["Enter it, the app looks official", "Refuse, it is a scam", "Enter only the first 12 words"],
        ok: 1, why: "No legitimate airdrop needs your seed phrase. Entering it hands over your wallet.",
      },
      {
        id: "s2", title: "Phishing and fake support",
        body: `Most losses come from tricks, not clever hacks.

• <b>Fake support</b>: you post a problem and get a DM from "support" offering help. Real teams do not DM first.
• <b>Lookalike sites</b>: one letter off in the address, often promoted through ads or search results.
• <b>Urgency</b>: "your account will be closed in 10 minutes" is designed to rush you.
• <b>Impersonators</b>: copied names and photos of admins in Telegram groups.

Bookmark the sites you use, check usernames carefully, and slow down whenever something feels rushed.`,
        q: "You post a wallet issue and someone DMs you offering support. Most likely?",
        opts: ["A scammer posing as support", "The official team being proactive", "A random act of kindness"],
        ok: 0, why: "Unsolicited support DMs are a classic scam. Use official channels only.",
      },
      {
        id: "s3", title: "Approvals and revoking",
        body: `When you use a DeFi app, you often sign an <b>approval</b> that lets its smart contract spend a token from your wallet.

• Many apps ask for <b>unlimited</b> approval by default.
• If that contract is malicious or later hacked, it can drain the approved token, even months later.
• Read what you sign. "Approve", "setApprovalForAll" and "permit" signatures grant spending power.

Good habits: approve only what you need, and regularly review and <b>revoke</b> old approvals with a trusted tool such as revoke.cash or your block explorer's token approval checker.`,
        q: "Why revoke old token approvals?",
        opts: ["To earn extra yield", "So a hacked or malicious contract cannot spend your tokens", "To make transactions faster"],
        ok: 1, why: "Open approvals keep spending power alive. Revoking removes it.",
      },
      {
        id: "s4", title: "Hardware and cold storage",
        body: `A <b>hardware wallet</b> keeps your private keys on a small device that never exposes them to your computer or phone.

• Transactions are confirmed on the device's own screen, so malware on your PC cannot sign for you.
• Buy direct from the maker, never second-hand, and set it up yourself.
• Keep a hot wallet with small amounts for daily use and a <b>cold</b> wallet for long-term savings.

Always check the address and amount on the device screen before you confirm. The device protects keys, not careless approvals.`,
        q: "Where should you buy a hardware wallet?",
        opts: ["A cheap second-hand listing", "Directly from the manufacturer", "From someone in a Telegram group"],
        ok: 1, why: "Buying direct avoids devices that may have been tampered with.",
      },
      {
        id: "s5", title: "Scam patterns",
        body: `Scams change names but repeat the same shapes.

• <b>Guaranteed returns</b>: nobody can promise profits.
• <b>Giveaways</b>: "send 1, get 2 back" is always theft.
• <b>Pig butchering</b>: a friendly stranger builds trust for weeks, then pushes a fake trading site.
• <b>Rug pulls</b>: a new token with locked-out sellers or a team that vanishes with the liquidity.
• <b>Recovery scams</b>: people who promise to get back stolen funds for a fee.

Warning signs: pressure, secrecy, and being asked to move off a trusted platform.`,
        q: "Someone you met online last month urges you onto a new trading site. What is this?",
        opts: ["A lucky tip", "A common pig butchering pattern", "Standard investing advice"],
        ok: 1, why: "Slow trust-building followed by a push to a new platform is the pig butchering playbook.",
      },
      {
        id: "s6", title: "Account security: 2FA and Telegram",
        body: `Your exchange, email and Telegram accounts guard your crypto too.

• Use an <b>authenticator app</b> or security key for 2FA. SMS can be hijacked through SIM swaps.
• Use a <b>password manager</b> and a unique password everywhere. Your email deserves the strongest one.
• In Telegram, turn on <b>Two-Step Verification</b> (Settings › Privacy and Security) and set a recovery email.
• Hide your phone number and limit who can add you to groups.
• Never share login codes. Telegram will never DM you asking for them.`,
        q: "Which 2FA method is weakest?",
        opts: ["SMS codes", "An authenticator app", "A hardware security key"],
        ok: 0, why: "SMS codes can be stolen through SIM swap attacks; apps and keys are much stronger.",
      },
    ],
  },
];

const trackOf = (key) => TRACKS.find((t) => t.key === key);
const lessonOf = (id) => {
  const track = trackOf(id?.[0]);
  const i = track ? track.lessons.findIndex((l) => l.id === id) : -1;
  return i < 0 ? null : { track, lesson: track.lessons[i], index: i };
};

async function doneSet(ctx) {
  const rows = await db.all(ctx.env, "SELECT lesson_id FROM academy_progress WHERE user_id = ?", ctx.user.id);
  return new Set(rows.map((r) => r.lesson_id));
}
const countDone = (track, done) => track.lessons.filter((l) => done.has(l.id)).length;
const chatOf = (q) => q.message?.chat.id ?? q.from.id;

// Edits in place, except when the button sits on a photo whose caption can't hold the text
// (1024 chars): then the photo is replaced by a fresh text message.
async function render(ctx, q, text, markup) {
  const photo = q.message && (q.message.photo || q.message.caption !== undefined);
  if (!photo || text.length <= 1024) return edit(ctx, q, text, markup);
  await api(ctx.env, "deleteMessage", { chat_id: q.message.chat.id, message_id: q.message.message_id });
  return say(ctx, chatOf(q), text, markup);
}

function homeView(ctx, done) {
  const lines = TRACKS.map((t) => {
    const n = countDone(t, done);
    return has(ctx, t.tier) ? `${t.icon} <b>${t.name}</b>  ${n}/${t.lessons.length}${n === t.lessons.length ? " ✓" : ""}` : `🔒 <b>${t.name}</b>  Pro`;
  });
  const total = TRACKS.reduce((s, t) => s + countDone(t, done), 0);
  const text = `◆ <b>TITAN ACADEMY</b>\n\nShort lessons, one quick check each. Learn at your own pace.\n\n${lines.join("\n")}\n\n${total ? `You have passed ${total} lesson${total === 1 ? "" : "s"}. Keep going. ✨` : "Start with Foundations. Every Titan does."}`;
  const rows = TRACKS.map((t) => {
    const n = countDone(t, done);
    const label = has(ctx, t.tier) ? `${t.icon} ${t.name} ${n}/${t.lessons.length}${n === t.lessons.length ? " ✓" : ""}` : `🔒 ${t.name}`;
    return [cb(label, `ac:t:${t.key}`)];
  });
  return { text, markup: kb(...rows, [cb("🏛 Hub", "hub")]) };
}

function trackView(track, done, bot) {
  const n = countDone(track, done);
  const list = track.lessons.map((l, i) => `${done.has(l.id) ? "✓" : "○"} ${i + 1}. ${esc(l.title)}`).join("\n");
  const text = `◆ <b>${track.name.toUpperCase()}</b>\n\n${list}\n\n${n === track.lessons.length ? "Track complete. Revisit any lesson as a refresher." : `${n}/${track.lessons.length} done.`}`;
  const rows = track.lessons.map((l, i) => [cb(`${done.has(l.id) ? "✓ " : ""}${i + 1}. ${l.title}`, `ac:l:${l.id}`)]);
  if (n === track.lessons.length) rows.push([url("📣 Share", shareLink(track, bot))]);
  return { text, markup: kb(...rows, [cb("‹ Back", "ac:home"), cb("🏛 Hub", "hub")]) };
}

function lessonView({ track, lesson, index }, done) {
  const mark = done.has(lesson.id) ? " ✓" : "";
  const opts = lesson.opts.map((o, i) => `${"ABC"[i]}. ${esc(o)}`).join("\n");
  const text = `◆ <b>${track.name.toUpperCase()} ${index + 1}/${track.lessons.length}</b>${mark}\n<b>${esc(lesson.title)}</b>\n\n${lesson.body}\n\n<b>Quick check:</b> ${esc(lesson.q)}\n${opts}\n\n${NFA}`;
  const answers = lesson.opts.map((_, i) => cb("ABC"[i], `ac:a:${lesson.id}:${i}`));
  return { text, markup: kb(answers, [cb("‹ Back", `ac:t:${track.key}`), cb("🏛 Hub", "hub")]) };
}

const shareLink = (track, bot) => `https://t.me/share/url?url=https://t.me/${bot}&text=${encodeURIComponent(`I just completed the ${track.name} track at Titan Academy with OrbitTitans 🎓`)}`;

// Re-checks tier for the track; sends the upsell and returns false when locked.
async function allowed(ctx, q, track) {
  if (has(ctx, track.tier)) return true;
  await need(ctx, track.tier, chatOf(q));
  return false;
}

async function onCallback(ctx, q, parts) {
  const [action, id, opt] = parts;
  const show = async (v) => { await answer(ctx, q); await render(ctx, q, v.text, v.markup); };

  if (action === "home") {
    if (!has(ctx, "scout")) { await answer(ctx, q); return need(ctx, "scout", chatOf(q)); }
    return show(homeView(ctx, await doneSet(ctx)));
  }
  if (action === "t") {
    const track = trackOf(id);
    if (!track) return answer(ctx, q, { text: "That track is not available." });
    if (!(await allowed(ctx, q, track))) return answer(ctx, q);
    return show(trackView(track, await doneSet(ctx), ctx.c.bot));
  }
  const found = lessonOf(id);
  if (!found) return answer(ctx, q, { text: "That lesson is not available." });
  if (!(await allowed(ctx, q, found.track))) return answer(ctx, q);
  const { track, lesson, index } = found;

  if (action === "l") return show(lessonView(found, await doneSet(ctx)));

  if (action === "a") {
    const pick = Number(opt);
    if (!Number.isInteger(pick) || pick < 0 || pick >= lesson.opts.length) return answer(ctx, q);
    const back = [cb("‹ Back", `ac:t:${track.key}`), cb("🏛 Hub", "hub")];
    const head = `◆ <b>${track.name.toUpperCase()} ${index + 1}/${track.lessons.length}</b>\n<b>${esc(lesson.title)}</b>\n\n`;
    if (pick !== lesson.ok) {
      await answer(ctx, q, { text: "Not quite. Have another go." });
      return render(ctx, q, `${head}❌ <b>Not quite.</b>\n\n${esc(lesson.why)}`, kb([cb("↻ Try again", `ac:l:${lesson.id}`)], back));
    }
    const res = await db.run(ctx.env, "INSERT OR IGNORE INTO academy_progress (user_id, lesson_id, completed_at) VALUES (?, ?, ?)", ctx.user.id, lesson.id, now());
    const fresh = Number(res?.meta?.changes || 0) > 0;
    const done = await doneSet(ctx);
    await answer(ctx, q, { text: "Correct! ✅" });
    // Celebrate only on the answer that finishes the track for the first time.
    if (fresh && countDone(track, done) === track.lessons.length) {
      const nextTrack = TRACKS.find((t) => countDone(t, done) < t.lessons.length);
      return render(ctx, q,
        `${head}✅ ${esc(lesson.why)}\n\n🎓 <b>${track.name} complete!</b>\n\nAll ${track.lessons.length} lessons passed. That is real progress, Titan. Share the win or keep the momentum going.`,
        kb([url("📣 Share", shareLink(track, ctx.c.bot))], nextTrack ? [cb(`${nextTrack.icon} Next: ${nextTrack.name}`, `ac:t:${nextTrack.key}`)] : [], [cb("‹ Academy", "ac:home"), cb("🏛 Hub", "hub")]));
    }
    const next = track.lessons[index + 1];
    return render(ctx, q, `${head}✅ <b>Correct!</b>\n\n${esc(lesson.why)}`,
      kb(next ? [cb("Next lesson ›", `ac:l:${next.id}`)] : [], back));
  }
  return answer(ctx, q);
}

export default {
  name: "academy",
  hub: { label: "🎓 Academy", data: "ac:home", tier: "scout" },
  commands: {
    academy: {
      tier: "scout",
      run: async (ctx, chatId) => {
        const v = homeView(ctx, await doneSet(ctx));
        await say(ctx, chatId, v.text, v.markup);
      },
    },
  },
  callbacks: { prefix: "ac", run: onCallback },
  TRACKS, // exported for tests
};
