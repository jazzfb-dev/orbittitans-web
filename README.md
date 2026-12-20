<div align="center">

<img src="public/assets/brand/logo-stacked.svg" width="260" alt="OrbitTitans" />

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
| <img src="public/assets/brand/logo-horizontal.svg" width="300" alt="Horizontal logo" /> | <img src="public/assets/brand/app-icon.svg" width="96" alt="App icon" /> |

| Colour | Hex | Use |
|---|---|---|
| Black | `#0A0B0A` | Background |
| Graphite | `#111311` / `#1A1D1A` | Cards and surfaces |
| Grey | `#A3A9A0` | Secondary text |
| Lime | `#A3E635` | Brand accent, buttons |
| Lime light | `#C6FF3D` | Highlights and glows |
| Off-white | `#F2F4EF` | Headings and body text |

Type: **Unbounded** for display, **Inter Tight** for body, **JetBrains Mono** for labels.

All logo files live in `public/assets/brand/`:

| File | Use |
|---|---|
| `logo-horizontal.svg` / `@2x.png` | Main logo on dark backgrounds |
| `logo-horizontal-light.svg` | Main logo on light backgrounds |
| `logo-stacked.svg` / `@2x.png` | Square spaces, banners, merch |
| `logo-mark.svg` / `logo-mark-512.png` | Crown on its own |
| `logo-mark-white.svg`, `logo-mark-black.svg` | One-colour versions |
| `app-icon.svg`, `icon-192.png`, `icon-512.png` | App and Mini App icons |
| `telegram-avatar.png` | Bot, channel and group profile photo (640×640, safe for Telegram's circle crop) |
| `favicon-32.png`, `apple-touch-icon.png` | Browser icons |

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
  assets/brand/    Crown logos, icons and Telegram avatar
  assets/og.png    Social share image
src/worker.js      Worker for /api/* (health check today, bot webhooks later)
design/            Share image source and logo generator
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
  bot: "OrbitTitansBot",       // t.me/OrbitTitansBot (leave empty to fall back to the channel)
  channel: "OrbitTitans_Intel", // t.me/OrbitTitans_Intel
  group: "OrbitVault_web",     // t.me/OrbitVault_web
};
```

Tier prices live in `public/index.html` under `#memberships` (Scout ★250, Pro ★750, Council ★2,500 per month). Keep them in sync with the Stars invoices your bot creates.

## Deploy to Cloudflare

**From your machine**

```bash
npx wrangler login
npm run deploy
```

Then add your domain under *Workers & Pages → orbittitans-web → Settings → Domains & Routes*.

**Automatically from GitHub**

1. Create a Cloudflare API token with the *Edit Cloudflare Workers* template.
2. In this repo's *Settings → Secrets and variables → Actions*, add secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and a variable `CLOUDFLARE_DEPLOY` set to `true`.
3. Every push to `main` now deploys through `.github/workflows/deploy.yml`.

Or connect the repo in the Cloudflare dashboard with *Workers Builds*, which needs no secrets here.

## Roadmap

- [ ] Telegram bot webhook in `src/worker.js` (Stars invoices, `successful_payment`, invite links)
- [ ] D1 database for members, subscriptions and referrals
- [ ] Telegram Mini App dashboard with TON Connect
- [ ] Research archive pages

## Compliance notes

Digital goods sold inside the Telegram bot or Mini App must be paid in **Telegram Stars** under Telegram's rules. The site copy says research and education only, not financial advice. Review the legal templates before launch.

## License

[MIT](LICENSE)
