# OrbitTitans Telegram automation

One lightweight bot, running inside the existing `orbittitans-web` Worker. No servers, no extra services: a webhook, two daily cron triggers and a small D1 database.

```
Telegram ──webhook──▶ /api/telegram ──▶ src/bot/handlers.js ──▶ D1 (orbittitans-bot)
Cron 14:00 UTC ─────▶ channel post + membership expiry
Cron 18:00 UTC ─────▶ Vault thread (Mon, Fri)
Banners ────────────▶ public/assets/tg/*.jpg (served by the site, sent by URL)
```

## What it does

**Channel · @OrbitTitans_Intel** (daily, 14:00 UTC)

| Day | Post | Art |
|---|---|---|
| Mon | Monday Orbit: one weekly focus and a "your move" | `monday` |
| Tue | Titan Academy: a 2-minute lesson, details folded in an expandable quote | `academy` |
| Wed | Safety Check: one habit that keeps scammers out | `safety` |
| Thu | Research Desk: how the desk thinks, with a member CTA | `research` |
| Fri | Community Pulse: banner plus a native poll | `pulse` |
| Sat | Titan Terms: one Web3 term in plain English | `terms` |
| Sun | Orbit Recap: links to every post of the week, plus a share ask | `recap` |

Every channel post carries **↗ Share** (links to the post itself), **💬 Discuss in the Vault** and **♛ Join OrbitTitans** (a deep link tagged with the post type, so you can see which posts bring people in). Content rotates by week, so each list runs 6 to 12 weeks before repeating. Market-flavoured posts end with "Education only. Not financial advice."

**Your own posts.** Send the bot any text (formatting, links and emoji are kept). It replies with a preview on a banner and buttons: **Art ↻** cycles the banner, **Publish now**, **Next slot** (replaces the next evergreen post; the Friday poll and Sunday recap always run) or **Discard**. Posts longer than a photo caption (1,024 characters) go out with the banner as a large preview above the text.

**Vault group · @OrbitVault_web**

- One welcome card at a time: new members get a branded welcome with Rules, Channel and bot buttons; the previous welcome and the join/leave notices are tidied away.
- Monday "Weekly goals" and Friday "Wins & lessons" threads (18:00 UTC, pinned silently) for a collaborative vibe.
- `/rules`, `/links`, `/invite` in the group.
- Light anti-spam: links from people who joined less than 24 hours ago are removed.

**Bot · @ObritTitansBot**

- `/start` card with Memberships, Free channel, The Vault, Invite friends, Help. Everything edits in place, no chat clutter.
- Memberships: Scout ★250, Pro ★750, Council ★2,500 as 30-day **Telegram Stars subscriptions** (`createInvoiceLink` with `subscription_period`). The site's `tier_*` buttons open the right tier directly.
- After payment: a welcome, one-time invite links (24 h, single use) to the private chats, a thank-you to the inviter and a ping to admins. Renewals are recorded silently; lapsed members are removed a day after expiry with a kind note and a renew button.
- Referrals: `/invite` gives a personal link (`?start=ref_<code>`), a share button and live counts. The site's `?ref=CODE` already passes through.
- `/subscription`, `/support <message>` (forwarded to admins, who answer with `/reply <id> <text>`), `/rules`, `/help`.

**Admin tools** (shown only in admins' own chat with the bot): `/schedule`, `/preview [kind]`, `/postnow`, `/stats`, `/reply`.

## Setup (about 10 minutes)

The D1 database `orbittitans-bot` already exists with its tables, and `wrangler.jsonc` points at it.

1. **Secrets.** In Cloudflare: *Workers & Pages → orbittitans-web → Settings → Variables and Secrets*, add two **Secrets**:
   - `MY_BOT_TOKEN`: the token from @BotFather (already added). `TELEGRAM_BOT_TOKEN` also works.
   - `TELEGRAM_WEBHOOK_SECRET`: any long random string (letters, digits, `_` and `-` only, up to 256 characters).

   Or from a terminal: `npx wrangler secret put TELEGRAM_WEBHOOK_SECRET`.
2. **Deploy.** Merge this PR. Workers Builds deploys it.
3. **Make the bot an admin** in the channel (post, edit, delete messages) and in the Vault (delete messages, ban users, pin messages, invite users).
4. **Group privacy off** so the anti-spam can see links: @BotFather → `/mybots` → ObritTitansBot → Bot Settings → Group Privacy → Turn off.
5. **Run setup.** Open `https://orbittitans-web.jazzfb645.workers.dev/api/telegram/setup?key=<TELEGRAM_WEBHOOK_SECRET>`. It sets the webhook, every command menu, descriptions, the menu button and suggested admin rights, and returns `getWebhookInfo`. Safe to run again any time.
6. **Claim admin.** Within an hour of step 5, send `/claim` to the bot. You become admin and get the admin command menu. (Or put your id from `/whoami` in `ADMIN_IDS` in `wrangler.jsonc`.)
7. **Bot picture.** In @BotFather → Edit Bot → Edit Description Picture, upload `public/assets/tg/botintro.jpg` (640×360). The profile photo is `brand/telegram-avatar.png`.
8. **Paid chats (when ready).** Create private groups for members and the Council, add the bot as admin, and put their ids in `MEMBERS_CHAT_ID` and `COUNCIL_CHAT_ID` in `wrangler.jsonc`. Until then, the bot tells new members that access is being set up and pings you.

Check it: `/api/health` shows `"bot": true, "webhook_secret": true, "db": true`. Send `/preview` to the bot to see tomorrow's post.

## Command menus

`/api/telegram/setup` sets these automatically. If you prefer BotFather (`/setcommands`), paste:

```
start - Main menu
members - Memberships and prices
invite - Your personal invite link
subscription - Your membership
support - Talk to the team
rules - Community rules
help - What I can do
```

Group menu: `rules`, `links`, `invite`. Admin menu (admins only): the list above plus `schedule`, `preview`, `postnow`, `stats`, `reply`, `whoami`.

## Art

16 banners in `public/assets/tg/`, 1280×720 JPEG in the brand style (black, graphite, lime, crown mark, Unbounded / Inter Tight / JetBrains Mono). Edit `design/tg/banner.html` and run `npm run render:tg` (needs Playwright) to regenerate.

`monday` `academy` `safety` `research` `pulse` `terms` `recap` · `welcome` `goals` `wins` · `start` `members` `invite` · `announce` `live` · `botintro` (640×360)

## Change things

- Words: `src/bot/content.js` (library and weekly rhythm) and `src/bot/handlers.js` (bot replies).
- Times: `triggers.crons` in `wrangler.jsonc` (UTC). Keep `0 18 * * *` as the Vault cron, or update `scheduled()` in `src/worker.js`.
- Prices: `TIERS` in `src/bot/core.js`. Keep them in sync with the website.
- Tests: `npm test` runs the bot offline against a mocked Telegram and an in-memory database.
