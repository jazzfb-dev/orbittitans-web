<div align="center">

<img src="brand/logo-stacked.svg" width="260" alt="OrbitTitans" />

**Intelligence for the next orbit.**
Premium Web3 intelligence, education and community on Telegram, paid with Telegram Stars.

<img src="docs/preview.jpg" alt="OrbitTitans website preview" width="100%" />

</div>

## What's here

The marketing website for OrbitTitans, built to deploy on **Cloudflare Workers with Static Assets**.

- **Zero build step.** Hand-written HTML, CSS and JavaScript, no framework, about 40 KB before fonts.
- **Brand system.** Black, graphite grey and lime green with a crown mark, set as CSS variables in `public/styles.css`.
- **On-trend design.** Soft glows, film grain, glass nav, animated orbit hero with the crown, bento grid, cursor spotlight cards, glowing pricing and scroll reveals.
- **Accessible.** Semantic landmarks, skip link, visible focus, native `<details>` FAQ and full `prefers-reduced-motion` support.
- **Secure by default.** Strict Content Security Policy and security headers in `public/_headers`.
- **Telegram-ready.** Every button opens the bot with a deep-link start parameter (`tier_scout`, `tier_pro`, `tier_council`), and `?ref=CODE` on the site is carried into the bot as `ref_CODE` for referrals.

## Brand

| | |
|---|---|
| <img src="brand/logo-horizontal.svg" width="300" alt="Horizontal logo" /> | <img src="brand/app-icon.svg" width="96" alt="App icon" /> |

| Colour | Hex | Use |
|---|---|---|
| Black | `#0A0B0A` | Background |
| Graphite | `#111311` / `#1A1D1A` | Cards and surfaces |
| Grey | `#A3A9A0` | Secondary text |
| Lime | `#A3E635` | Brand accent, buttons |
| Lime light | `#C6FF3D` | Highlights and glows |
| Off-white | `#F2F4EF` | Headings and body text |

Type: **Unbounded** for display, **Inter Tight** for body, **JetBrains Mono** for labels.

The full logo kit lives in `brand/`. The site itself only ships the few files it uses, in `public/assets/brand/`.

| File | Use |
|---|---|
| `logo-horizontal.svg` / `@2x.png` | Main logo on dark backgrounds |
| `logo-horizontal-light.svg` | Main logo on light backgrounds |
| `logo-stacked.svg` / `@2x.png` | Square spaces, banners, merch |
| `logo-mark.svg` / `logo-mark-512.png` | Crown on its own |
| `logo-mark-white.svg`, `logo-mark-black.svg` | One-colour versions |
| `app-icon.svg`, `icon-512.png` | App and Mini App icons |
| `telegram-avatar.png` | Bot, channel and group profile photo (640×640, safe for Telegram's circle crop) |

The wordmarks are outlined paths, so they render the same everywhere without fonts. `design/build_logos.py` regenerates them.

## Project structure

```
public/            Static site served by Workers Static Assets
  index.html       Landing page
  styles.css       Design tokens and all styles
  main.js          Telegram links, referral pass-through, animations
  terms.html       Terms template (have it reviewed by a lawyer)
  privacy.html     Privacy template (have it reviewed)
  404.html         Not-found page
  _headers         Security and cache headers
  assets/brand/    Logo and icons used by the site
  assets/og.jpg    Social share image
src/worker.js      Worker for /api/*: health check, Telegram webhook, cron posts
src/bot/           Bot logic, content library and scheduler
migrations/        D1 schema for the bot
test/              Offline bot tests (npm test)
brand/             Full logo kit, Telegram avatar and PNG exports
design/            Share image source, logo generator and Telegram banners (design/tg)
wrangler.jsonc     Cloudflare config
```

## Quick start

```bash
npm install
npm run dev        # http://localhost:8787
```

## Configure

Telegram usernames live at the top of `public/main.js`:

```js
const SITE = {
  bot: "ObritTitansBot",       // t.me/ObritTitansBot (leave empty to fall back to the channel)
  channel: "OrbitTitans_Intel", // t.me/OrbitTitans_Intel
  group: "OrbitVault_web",     // t.me/OrbitVault_web
};
```

Tier prices live in `public/index.html` under `#memberships` (Scout ★250, Pro ★750, Council ★2,500 per month). Keep them in sync with the Stars invoices your bot creates.

## Deploy to Cloudflare

The site runs on the Cloudflare Worker `orbittitans-web`, connected to this repo with **Workers Builds**. Every push to `main` builds and deploys automatically with `npx wrangler deploy`. Build logs are in the Cloudflare dashboard under *Workers & Pages → orbittitans-web → Deployments*.

To deploy by hand from your machine:

```bash
npx wrangler login
npm run deploy
```

Add a custom domain under *Workers & Pages → orbittitans-web → Settings → Domains & Routes*.

## The Orbit (community forum)

`/orbit` is the community forum: spaces, threads, five reactions (♛ 🔥 💡 ✅ 🙏, no downvotes), best answers, profiles with a helpful score, search, and a live chat per space. Code is in `src/web/forum*.js` and `public/orbit.js`; tables are in `migrations/0011_orbit.sql`.

- **Sign-in** is Telegram only. Inside Telegram (`/orbit` in the bot) the Mini App signs people in automatically. On the website, "Log in with Telegram" appears once you set it up:
  1. In @BotFather open the Mini App, pick the bot, then **Login Widget**. Add `https://orbittitans-web.jazzfb645.workers.dev` and `https://orbittitans-web.jazzfb645.workers.dev/orbit/auth/callback` as Allowed URLs.
  2. Put the **Client ID** in `TG_CLIENT_ID` in `wrangler.jsonc`.
  3. Add the **Client Secret** as a secret: `npx wrangler secret put TG_CLIENT_SECRET`.
- **Safety:** wallet addresses, seed phrases, "DM me", presale/airdrop/claim links and fund "recovery" offers are blocked before posting. New free accounts can reply at once, and start threads, post links and add images after 24 hours. Three reports hide a post and send the admins Approve / Remove / Mute buttons in the bot.
- **Live chat** runs on one Durable Object per space (WebSocket Hibernation, keeps the last 200 messages).
- **No coin tipping**, no wallets and no payments in the forum, by design.
- Apply the tables once (0010 and 0011): `npx wrangler d1 migrations apply orbittitans-bot --remote`.

## Roadmap

- [x] Telegram bot: channel autoposting, Vault welcome, Stars subscriptions, referrals (see [docs/telegram.md](docs/telegram.md))
- [x] D1 database for members, subscriptions and referrals
- [ ] Telegram Mini App dashboard with TON Connect
- [ ] Research archive pages

## Compliance notes

Digital goods sold inside the Telegram bot or Mini App must be paid in **Telegram Stars** under Telegram's rules. The site copy says research and education only, not financial advice. Review the legal templates before launch.

## License

[MIT](LICENSE)
