// The weekly rhythm and the evergreen content library.
//
// Channel features (13:00 UK weekdays, 14:00 weekends)   Vault group (19:00 UK)
//   Mon  Monday Orbit              Mon  Weekly goals thread
//   Tue  Titan Academy             Fri  Wins & lessons thread
//   Wed  Safety Check
//   Thu  Research Desk
//   Fri  Community Pulse (poll)
//   Sat  Titan Terms
//   Sun  Orbit Recap (auto-built from the week's posts)
//
// A queued admin draft replaces the evergreen post on the next slot,
// except Friday's poll and Sunday's recap, which always run.
// Items rotate by week number, so each list runs for weeks before repeating.

import { esc } from "./core.js";

const NFA = "<i>Education only. Not financial advice.</i>";

export const SLOTS = {
  1: { kind: "monday", tag: "MONDAY ORBIT", hashtag: "#MondayOrbit" },
  2: { kind: "academy", tag: "TITAN ACADEMY", hashtag: "#Academy" },
  3: { kind: "safety", tag: "SAFETY CHECK", hashtag: "#SafetyCheck" },
  4: { kind: "research", tag: "RESEARCH DESK", hashtag: "#ResearchDesk" },
  5: { kind: "pulse", tag: "COMMUNITY PULSE", hashtag: "#Pulse" },
  6: { kind: "terms", tag: "TITAN TERMS", hashtag: "#TitanTerms" },
  0: { kind: "recap", tag: "ORBIT RECAP", hashtag: "#Recap" },
};
export const GROUP_SLOTS = {
  1: { kind: "goals", tag: "WEEKLY GOALS" },
  5: { kind: "wins", tag: "WINS & LESSONS" },
};
export const KIND_TAG = Object.fromEntries(Object.values(SLOTS).map((s) => [s.kind, s]));

const LIB = {
  monday: [
    ["Liquidity first", "Before any narrative, look at where money is moving: stablecoin supply, exchange flows and funding rates.", "Pick one of the three and check it each morning this week. Post what you notice in the Vault."],
    ["Calendar before charts", "Token unlocks, upgrades and macro data move markets more than lines on a chart. Knowing the dates is half the edge.", "Write down three dates that matter to what you hold, and why."],
    ["Narratives have seasons", "AI, RWAs, L2s, memes: attention rotates. The question is never just what is hot, but what is early, crowded or fading.", "Name one narrative you think is early and one you think is crowded."],
    ["Risk before return", "Every position has a way to lose. Contract risk, liquidity risk, custody risk. Name it before you size it.", "List the worst realistic outcome for your largest position."],
    ["Fewer, better trades", "Most losses come from too many decisions, not too few. A quiet week can be the best week.", "Set one rule you will not break this week, and share it."],
    ["Follow the builders", "Developer activity, shipping cadence and real users outlast hype. Check the commits, not just the tweets.", "Find one project that shipped something real last week."],
    ["Know your time frame", "A trader, an investor and a builder can read the same chart and all be right. Mixing time frames is how people get shaken out.", "Write down your time frame for each thing you hold."],
    ["Zoom out", "Weekly and monthly candles filter the noise. If it is not visible on the weekly, it may not matter yet.", "Look at your favourite asset on the weekly chart only, for a full week."],
  ],
  academy: [
    ["Wallets, simply", "A wallet does not hold coins. It holds keys that prove you own them on the blockchain.", "Custodial: a company holds the keys (easy, but you trust them).\nSelf-custody: you hold the keys (more control, more responsibility).\nMost people use both, for different amounts."],
    ["Gas fees", "Gas is what you pay the network to process your transaction. Busy network, higher price.", "On Ethereum, fees rise with demand. Layer-2s batch many transactions to cut costs.\nOn TON, fees are usually a fraction of a cent.\nTip: never use all of a token for gas. Keep a little of the native coin."],
    ["Stablecoins", "Tokens built to hold a steady value, usually one US dollar.", "Fiat-backed: cash and bonds in a bank (USDT, USDC).\nCrypto-backed: over-collateralised with other crypto (DAI).\nAlgorithmic: held by code and incentives. History says be careful."],
    ["What is DeFi?", "Decentralised finance: lending, trading and earning through smart contracts instead of banks.", "Upside: open to anyone, runs 24/7, transparent on-chain.\nRisk: bugs, bad oracles and governance attacks.\nRule one: only use what you understand."],
    ["Reading a token's supply", "Price means little without supply. Market cap = price × circulating supply.", "Check circulating vs total supply.\nCheck the unlock schedule for team and investors.\nBig unlocks ahead can mean selling pressure."],
    ["Liquidity pools", "Pools of two tokens that let people swap without an order book. Providers earn a share of fees.", "Impermanent loss: if prices move apart, you can end up with less than if you had held.\nHigh APY often means high risk. Ask where the yield comes from."],
    ["Layer-1 vs Layer-2", "Layer-1 is the base chain. Layer-2 runs on top to make it faster and cheaper.", "L1: Bitcoin, Ethereum, TON, Solana.\nL2: Arbitrum, Optimism, Base and others settle back to Ethereum.\nBridging between them has its own risks. Use official bridges."],
    ["Dollar-cost averaging", "Buying a fixed amount on a schedule instead of all at once.", "It removes the stress of timing the market.\nIt does not remove risk.\nIt works best with a long time frame and a clear plan."],
    ["Telegram Stars & TON", "Stars are Telegram's in-app currency for digital goods. TON is the blockchain Telegram's ecosystem builds on.", "Stars: bought in Telegram, spent in bots and Mini Apps.\nTON: a crypto network with its own wallets and tokens.\nYou can use Stars without ever touching crypto."],
    ["How to read a whitepaper", "Skip the hype pages. Look for four things.", "1. What problem it solves, and for whom.\n2. Why it needs a token at all.\n3. Who controls upgrades and treasury.\n4. Where the revenue comes from."],
  ],
  safety: [
    ["Your seed phrase is the vault", "Anyone with your 12 or 24 words owns your wallet. No support team ever needs them.", "Write it on paper or metal. Never in a photo, cloud note or chat."],
    ["Fake support DMs", "Scammers copy names and photos of admins. Real OrbitTitans admins never DM you first.", "If someone offers help in DMs, block and report. Ask in the Vault instead."],
    ["Check the link, twice", "Phishing sites look identical to the real thing, down to one letter.", "Bookmark the sites you use and only open them from your bookmarks."],
    ["Token approvals", "Approving a contract can let it move your tokens later, sometimes without limit.", "Review and revoke old approvals regularly with a trusted revoke tool."],
    ["Too good to be true", "Guaranteed returns, doubling schemes and urgent deadlines are the oldest tricks around.", "If it creates urgency, slow down. Real opportunities survive a day of thought."],
    ["Hot and cold", "Keep a small hot wallet for daily use and store the rest in a cold or hardware wallet.", "Treat the hot wallet like the cash in your pocket, not your savings."],
    ["Airdrop bait", "Random tokens in your wallet can be traps. Interacting with them can trigger a malicious approval.", "Ignore tokens you did not expect. Do not try to sell them on unknown sites."],
    ["Protect your Telegram", "Your Telegram account is a key too. Turn on two-step verification in Settings › Privacy and Security.", "Add a recovery email you control, and never share login codes."],
  ],
  research: [
    ["How we score a protocol", "Every deep dive answers the same five questions: users, revenue, token value capture, risks and the team behind it.", "Members get the full scorecard and our thesis. No shilling, ever."],
    ["Reading unlock schedules", "Large unlocks change supply and behaviour. We map them weeks ahead so there are no surprises.", "Pro members get the desk notes on the biggest upcoming unlocks."],
    ["Narrative vs reality", "We compare the story a project tells with what the chain shows: users, fees and retention.", "When they disagree, the chain usually wins."],
    ["Named risks", "Every thesis on the desk lists what would prove us wrong. If we cannot name the risk, we do not publish.", "That habit is worth copying in your own notes."],
    ["Following smart flows", "Exchange flows, large wallets and stablecoin moves often show up before headlines.", "This week's research looks at how to read them without overreacting."],
    ["The TON ecosystem map", "Wallets, DEXs, Mini Apps and infrastructure, mapped and grouped so you can see what is real and what is noise.", "Members see the full map and the projects we are watching."],
  ],
  pulse: [
    ["What are you focused on this month?", ["Learning the basics", "DeFi and yield", "Long-term holding", "Building something"]],
    ["Which narrative feels strongest to you?", ["AI x crypto", "Real-world assets", "TON and Telegram apps", "Bitcoin and L2s"]],
    ["How do you store most of your crypto?", ["Hardware wallet", "Self-custody app", "Exchange", "Mix of all three"]],
    ["What should the next Academy track cover?", ["On-chain analysis", "Smart contract safety", "Portfolio basics", "TON development"]],
    ["How often do you check prices?", ["Many times a day", "Once a day", "A few times a week", "Rarely"]],
    ["What would help you most right now?", ["More beginner lessons", "Deeper research", "Live sessions", "Tools and alerts"]],
    ["What is your biggest risk to manage?", ["Scams and phishing", "Emotional decisions", "Too much leverage", "Not enough research"]],
    ["Pick our next live session topic", ["Reading tokenomics", "Security deep dive", "Market cycles", "Ask the desk anything"]],
  ],
  terms: [
    ["TVL", "Total value locked: the value of assets deposited in a protocol. Useful, but easy to inflate with incentives."],
    ["FDV", "Fully diluted valuation: price × total supply, including tokens not yet unlocked. Compare it with market cap."],
    ["Slippage", "The gap between the price you expect and the price you get. It grows with trade size and thin liquidity."],
    ["Oracle", "A service that brings outside data, like prices, onto the blockchain. Bad oracle data has caused many DeFi exploits."],
    ["MEV", "Maximal extractable value: profit bots make by reordering transactions. It is why your swap sometimes gets a worse price."],
    ["Bridge", "A tool that moves assets between chains. Bridges hold large pools, which makes them a favourite target for hackers."],
    ["Staking", "Locking tokens to help secure a network in exchange for rewards. Check lock-up periods and slashing rules first."],
    ["Rug pull", "When a team drains liquidity or dumps tokens and disappears. Anonymous teams plus locked-for-no-one liquidity is a red flag."],
    ["Halving", "Bitcoin's block reward cuts in half roughly every four years, slowing new supply."],
    ["DAO", "Decentralised autonomous organisation: a group run by token votes. Check how concentrated the voting power is."],
    ["Airdrop", "Free tokens sent to users, often for early activity. Real ones never ask for your seed phrase."],
    ["Smart contract", "Code on a blockchain that runs exactly as written. That is both its strength and its risk."],
  ],
  goals: [
    "What is one thing you want to learn or build this week? Reply below and we will check in on Friday. 🎯",
    "New week, fresh orbit. Share one goal for the week, big or small. Accountability works better together.",
    "Monday check-in: what are you working on this week? Ask for help here, someone in the Vault has done it before.",
    "Set your one goal for the week below. Bonus points if it helps someone else in the Vault too.",
  ],
  wins: [
    "How did the week go? Share a win, a lesson or something that surprised you. Every bit counts. 🏆",
    "Friday wins thread. What moved forward this week? Mistakes and lessons welcome too, that is how we all learn.",
    "End of week check-in: did you hit Monday's goal? Tell us how it went, and cheer on someone else.",
    "Share one thing you learned this week that others in the Vault should know.",
  ],
};

const EPOCH = Date.UTC(2026, 0, 5); // a Monday
export const weekIndex = (d = new Date()) => Math.floor((d.getTime() - EPOCH) / (7 * 86400000));
export const isoWeek = (d = new Date()) => {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
  return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
};
const rotate = (list, d) => list[((weekIndex(d) % list.length) + list.length) % list.length];
// Picks this week's item, HTML-escaped for captions.
const pick = (list, d) => {
  const item = rotate(list, d);
  return Array.isArray(item) ? item.map((x) => (typeof x === "string" ? esc(x) : x)) : esc(item);
};

const header = (s, d) => `◆ <b>${s.tag}</b>  ·  <code>W${String(isoWeek(d)).padStart(2, "0")}</code>`;

// Builds the evergreen post for a kind. Returns { kind, title, art, caption, poll? }.
// title and caption are HTML-safe; poll text is plain.
export function buildPost(kind, d = new Date()) {
  const s = KIND_TAG[kind];
  const h = s ? header(s, d) : "";
  if (kind === "monday") {
    const [title, body, move] = pick(LIB.monday, d);
    return { kind, title, art: "monday", caption: `${h}\n\n<b>This week: ${title}</b>\n\n${body}\n\n<b>Your move →</b> ${move}\n\n${NFA}\n${s.hashtag}` };
  }
  if (kind === "academy") {
    const [title, body, more] = pick(LIB.academy, d);
    return { kind, title, art: "academy", caption: `${h}\n\n<b>${title}</b>\n\n${body}\n\n<blockquote expandable>${more}</blockquote>\n\nSave this for later and share it with a friend who is just starting.\n${s.hashtag}` };
  }
  if (kind === "safety") {
    const [title, body, tip] = pick(LIB.safety, d);
    return { kind, title, art: "safety", caption: `${h}\n\n<b>${title}</b>\n\n${body}\n\n<b>Do this today →</b> ${tip}\n${s.hashtag}` };
  }
  if (kind === "research") {
    const [title, body, more] = pick(LIB.research, d);
    return { kind, title, art: "research", caption: `${h}\n\n<b>${title}</b>\n\n${body}\n\n${more}\n\n${NFA}\n${s.hashtag}`, cta: "research" };
  }
  if (kind === "pulse") {
    const [question, options] = rotate(LIB.pulse, d);
    return { kind, title: esc(question), art: "pulse", caption: `${h}\n\n<b>${esc(question)}</b>\n\nOne tap below. Results shape what we cover next. 👇\n${s.hashtag}`, poll: { question, options } };
  }
  if (kind === "terms") {
    const [term, def] = pick(LIB.terms, d);
    return { kind, title: term, art: "terms", caption: `${h}\n\n<b>${term}</b>\n<blockquote>${def}</blockquote>\n\nWhich term should we decode next? Drop it in the Vault.\n${s.hashtag}` };
  }
  if (kind === "goals" || kind === "wins") {
    const g = Object.values(GROUP_SLOTS).find((x) => x.kind === kind);
    return { kind, title: g.tag, art: kind, caption: `◆ <b>${esc(g.tag)}</b>\n\n${pick(LIB[kind], d)}` };
  }
  return null; // recap is built from the week's posts in scheduler.js
}

// posts[].title is stored HTML-safe (see scheduler.js).
export function buildRecap(posts, c, d = new Date()) {
  const s = KIND_TAG.recap;
  const lines = posts.length
    ? posts.map((p) => `▸ <a href="https://t.me/${c.channel}/${p.message_id}">${p.title}</a>`).join("\n")
    : "A quiet week on the channel. The Vault was busy though.";
  return {
    kind: "recap",
    title: "Orbit Recap",
    art: "recap",
    caption: `${header(s, d)}\n\n<b>The week in one place</b>\n\n${lines}\n\nKnow someone who would enjoy this? Share the channel, it is the best way to help us grow. ♛\n${s.hashtag}`,
    cta: "share",
  };
}

// The channel's first post, also used when a recap would be empty.
export function buildIntro(c) {
  return {
    kind: "intro",
    title: "Welcome to OrbitTitans",
    art: "start",
    caption: `◆ <b>START HERE</b>

<b>Welcome to OrbitTitans.</b> ♛

Intelligence for the next orbit: clear research, simple lessons and a community that takes Web3 seriously.

<b>What lands here</b>
▸ Mon  the week's focus
▸ Tue  a 2-minute Academy lesson
▸ Wed  a safety habit
▸ Thu  notes from the research desk
▸ Fri  a community poll
▸ Sat  one Web3 term, decoded
▸ Sun  the week in one place

Say hi in the Vault, and share this channel with one friend who would enjoy it.

<i>Education only. Not financial advice.</i>
#StartHere`,
    cta: "share",
  };
}

export const LIBRARY = LIB;

/* ---------- Daily timetable (UK time, follows summer time) ----------
 * Built from published engagement data: UK lunch and evening commute peaks,
 * US morning and lunch, and the 13:00–17:00 UTC window when crypto audiences
 * on both sides of the Atlantic are most active.
 *
 *            UK      US East   US West   What
 * Weekdays   08:00   03:00     00:00     Daily Spark (UK commute)
 *            13:00   08:00     05:00     Main feature with banner (UK lunch, US morning)
 *            17:00   12:00     09:00     Daily quiz (UK commute home, US lunch, peak overlap)
 *            19:00   14:00     11:00     Vault talk in the group (UK evening, US afternoon)
 * Weekends   10:00   05:00     02:00     Daily Spark (later lie-in mornings)
 *            14:00   09:00     06:00     Main feature
 *            18:00   13:00     10:00     Daily quiz
 *            19:00   14:00     11:00     Vault talk
 */
export const TIMETABLE = {
  weekday: { 8: "spark", 13: "feature", 17: "quiz", 19: "vault" },
  weekend: { 10: "spark", 14: "feature", 18: "quiz", 19: "vault" },
};

export function londonTime(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday),
    hour: Number(parts.hour),
  };
}

export function slotAt(d = new Date()) {
  const t = londonTime(d);
  const table = t.dow === 0 || t.dow === 6 ? TIMETABLE.weekend : TIMETABLE.weekday;
  return { ...t, slot: table[t.hour] || null };
}

const DAY0 = Date.UTC(2026, 0, 1);
const dayIndex = (d) => Math.floor((d.getTime() - DAY0) / 86400000);
const daily = (list, d) => list[((dayIndex(d) % list.length) + list.length) % list.length];

const SPARKS = [
  "Not your keys, not your coins. If an exchange holds it, you hold an IOU.",
  "A 50% drop needs a 100% gain to recover. Protect the downside first.",
  "Bitcoin's supply is capped at 21 million. Most of it has already been mined.",
  "Before you buy, write one sentence on why. If you cannot, wait.",
  "Stablecoins now move trillions of dollars a year. Quiet rails, big flows.",
  "Check the contract address on the project's official site, never from a reply or DM.",
  "Market cap tells you size. Fully diluted value tells you what is still coming.",
  "Volatility is the price of admission. Position size is how you pay it calmly.",
  "Layer-2s batch transactions and settle back to the main chain. Cheaper, same security roots.",
  "The best research habit: note what would make you wrong, before you are right.",
  "TON is the blockchain behind much of Telegram's crypto ecosystem, including wallets inside the app.",
  "Gas fees spike when everyone rushes. Patience is often the cheapest transaction.",
  "A hardware wallet keeps keys offline. Your seed phrase backup matters just as much.",
  "Unlock schedules move supply. Check them before the market does.",
  "If a yield looks too high, ask who is paying it and why.",
  "Diversification protects you from being wrong. Concentration only pays if you are right.",
  "On-chain data is public. Anyone can verify, so learn to look.",
  "Read the docs before the hype thread. The docs have to be accurate. Threads do not.",
  "Two-step verification on Telegram and email takes two minutes and stops most takeovers.",
  "Revoking old token approvals is basic hygiene. Do it monthly.",
  "Halvings cut new Bitcoin supply. Demand decides what happens next.",
  "DCA turns timing stress into a routine. Boring can be a feature.",
  "Bridges move value between chains and hold big pools. Use official ones only.",
  "A DAO is only as decentralised as its voting power. Check the top holders.",
  "Liquidity is what lets you exit. Thin markets look fine until you need to sell.",
  "Every airdrop that asks for your seed phrase is a scam. Every single one.",
  "Smart contracts do exactly what the code says, which is not always what the website says.",
  "Learn one new term a day and in a month you will read research like a pro.",
  "Your edge is often patience. Most people cannot sit still.",
  "Community is a moat. Projects with real users survive bear markets.",
];

// Daily quiz: [question, options, correct index, explanation (max 200 chars)].
const QUIZ = [
  ["What is the maximum supply of Bitcoin?", ["21 million", "100 million", "No limit", "1 billion"], 0, "Bitcoin's supply is capped at 21 million coins by its protocol."],
  ["What does a seed phrase do?", ["Restores your wallet", "Speeds up transactions", "Lowers fees", "Hides your balance"], 0, "Your 12 or 24 words can restore the wallet anywhere. Anyone who has them owns your funds."],
  ["What is a stablecoin designed to do?", ["Hold a steady value", "Double every year", "Pay staking rewards", "Replace Bitcoin"], 0, "Stablecoins aim to track a reference value, usually one US dollar."],
  ["What is gas on Ethereum?", ["The fee to process a transaction", "A type of token", "A wallet app", "A mining reward"], 0, "Gas is the fee paid to the network to include and run your transaction."],
  ["What does DCA stand for?", ["Dollar-cost averaging", "Decentralised crypto asset", "Daily coin allocation", "Digital currency account"], 0, "Dollar-cost averaging means buying a fixed amount on a regular schedule."],
  ["What does TVL measure?", ["Value deposited in a protocol", "Daily trading volume", "Number of token holders", "Token price change"], 0, "Total value locked is the value of assets deposited in a protocol."],
  ["Which of these is a Layer-2 network?", ["Arbitrum", "Bitcoin", "TON", "Solana"], 0, "Arbitrum runs on top of Ethereum and settles back to it."],
  ["A real admin DMs you first offering help. What do you do?", ["Block and report", "Share your wallet", "Send a small test payment", "Click their link"], 0, "Real admins never DM first. Treat it as a scam."],
  ["What is slippage?", ["Gap between expected and actual price", "A failed transaction", "A wallet bug", "A staking penalty"], 0, "Slippage grows with trade size and thin liquidity."],
  ["What does FDV stand for?", ["Fully diluted valuation", "Final delivery value", "Fixed daily volume", "Fund deposit value"], 0, "FDV is price × total supply, including tokens not yet unlocked."],
  ["What is a cold wallet?", ["Keys kept offline", "A wallet with no funds", "An exchange account", "A frozen account"], 0, "Cold wallets keep private keys offline, away from internet threats."],
  ["What happens in a Bitcoin halving?", ["The block reward is cut in half", "The price halves", "Fees are cut in half", "Supply doubles"], 0, "Roughly every four years, new Bitcoin issued per block is cut in half."],
  ["What is impermanent loss?", ["Loss from prices moving apart in a pool", "A hacked wallet", "Paying high gas", "A delisted token"], 0, "Liquidity providers can end up worse off than holding if the pooled tokens diverge in price."],
  ["What currency do Telegram bots use for digital goods?", ["Telegram Stars", "TON only", "Bitcoin", "Credit card only"], 0, "Digital goods sold in bots and Mini Apps are paid in Telegram Stars."],
  ["What is an oracle in DeFi?", ["A source of outside data on-chain", "A trading bot", "A governance vote", "A type of wallet"], 0, "Oracles bring data such as prices onto the blockchain for smart contracts to use."],
  ["What is a rug pull?", ["A team draining funds and vanishing", "A price correction", "A network upgrade", "A token burn"], 0, "Watch for anonymous teams, unlocked liquidity and big team allocations."],
  ["What does staking usually involve?", ["Locking tokens to help secure a network", "Borrowing against a loan", "Mining with a GPU", "Selling at a profit"], 0, "Stakers lock tokens to support the network in return for rewards."],
  ["What is MEV?", ["Profit from reordering transactions", "A new stablecoin", "A wallet standard", "A mining pool"], 0, "Maximal extractable value is profit bots make by ordering transactions in a block."],
  ["Which network is closely tied to Telegram's crypto ecosystem?", ["TON", "Cardano", "Polkadot", "Litecoin"], 0, "TON powers wallets and many Mini Apps across Telegram."],
  ["What does a token approval allow?", ["A contract to move your tokens", "Faster withdrawals", "Lower fees", "Free airdrops"], 0, "Approvals let a contract spend your tokens. Revoke ones you no longer use."],
  ["What is market cap?", ["Price × circulating supply", "Total trading volume", "Price × total supply", "Number of holders"], 0, "Market cap uses circulating supply. FDV uses total supply."],
  ["What is a DAO?", ["A group run by token votes", "A crypto exchange", "A type of NFT", "A Layer-2"], 0, "Decentralised autonomous organisations make decisions through token-holder votes."],
  ["Why do bridges get hacked so often?", ["They hold large pools of funds", "They are always free", "They have no code", "They only use Bitcoin"], 0, "Bridges lock big pools of assets, which makes them high-value targets."],
  ["What is a whitepaper?", ["A document explaining a project", "A legal contract", "A price chart", "A wallet backup"], 0, "A whitepaper sets out what a project does, why and how. Read it critically."],
  ["What does 'not your keys, not your coins' mean?", ["Whoever holds the keys controls the coins", "Coins need a password", "Exchanges are always safe", "Keys expire yearly"], 0, "If a platform holds your keys, you are trusting it with your funds."],
  ["What is a smart contract?", ["Code on a blockchain that runs as written", "A signed PDF", "A legal agreement with a bank", "An exchange listing"], 0, "Smart contracts execute exactly as coded, bugs included."],
  ["What is liquidity?", ["How easily you can buy or sell", "A token's age", "Total supply", "A staking reward"], 0, "Deep liquidity means you can trade without moving the price much."],
  ["What is two-step verification?", ["A second code or password to log in", "Two wallets", "A double transaction", "A KYC check"], 0, "Turn it on for Telegram and email. It stops most account takeovers."],
  ["What is an airdrop?", ["Free tokens sent to users", "A price crash", "A network fee", "A failed trade"], 0, "Real airdrops never ask for your seed phrase."],
  ["What is circulating supply?", ["Tokens currently tradable", "All tokens ever possible", "Tokens burned", "Tokens held by the team"], 0, "Circulating supply excludes locked or not-yet-issued tokens."],
];

const VAULT = [
  "What is one thing in crypto you understood this week that confused you a month ago?",
  "Which tool or app do you open every day for crypto? Share your favourite.",
  "What is the best piece of crypto advice you ever got? And the worst?",
  "If you could ask the research desk one question, what would it be?",
  "What got you into Web3 in the first place?",
  "Which project are you learning about right now, and what made you curious?",
  "What is your number one rule for staying safe on-chain?",
  "Beginners welcome: drop a question you have been afraid to ask. No judgement here.",
  "What would you like the next Academy lesson to cover?",
  "Share a resource (article, video, thread) that taught you something real.",
  "What is one mistake you made early on that others can avoid?",
  "Which narrative do you think is overhyped right now, and why?",
  "How do you decide when to take profit? Share your approach.",
  "What does a perfect week of learning look like for you?",
  "Which Telegram Mini Apps or bots do you actually use?",
  "Hot take time: what is one popular opinion in crypto you disagree with?",
  "What are you building, studying or testing right now? Tell the Vault.",
  "How do you filter noise from signal on crypto social media?",
  "Who in the Vault helped you this week? Give them a shout-out.",
  "What is one habit that made you a better investor or builder?",
  "If you could only follow three sources for crypto news, which would they be?",
];

export function buildSpark(d = new Date()) {
  const text = esc(daily(SPARKS, d));
  return { kind: "spark", title: "Daily Spark", art: null, caption: `◇ <b>DAILY SPARK</b>\n\n${text}\n\n<i>Have a good one, Titans.</i> ♛` };
}

export function buildQuiz(d = new Date()) {
  const [question, options, correct, explanation] = daily(QUIZ, d);
  // Rotate the answer position so it is not always the first option.
  const shift = dayIndex(d) % options.length;
  const opts = options.map((_, i) => options[(i + shift) % options.length]);
  return { kind: "quiz", title: question, quiz: { question: `🧠 Daily quiz: ${question}`, options: opts, correct: opts.indexOf(options[correct]), explanation } };
}

export function buildVault(d = new Date()) {
  return { kind: "vault", title: "Vault talk", caption: `💬 <b>VAULT TALK</b>\n\n${esc(daily(VAULT, d))}\n\nReply below 👇` };
}

export const DAILY_LIBRARY = { SPARKS, QUIZ, VAULT };
