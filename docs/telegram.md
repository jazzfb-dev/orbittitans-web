# OrbitTitans Telegram automation

One lightweight bot, running inside the existing `orbittitans-web` Worker. No servers, no extra services: a webhook, an hourly cron trigger and a small D1 database.

```
Telegram ──webhook──▶ /api/telegram ──▶ src/bot/handlers.js ──▶ D1 (orbittitans-bot)
Cron hourly ────────▶ UK-time timetable: spark, feature, quiz, Vault talk
Banners ────────────▶ public/assets/tg/*.jpg (served by the site, sent by URL)
```

## What it does

**Daily timetable** (UK time, follows summer time automatically)

Built around published engagement data: UK commute and lunch peaks, US morning and lunch, and the 13:00 to 17:00 UTC window when crypto audiences on both sides of the Atlantic are most active.

| | Mon–Fri UK | Sat–Sun UK | US East | What |
|---|---|---|---|---|
| Spark | 08:00 | 10:00 | 03:00 / 05:00 | One-line tip or fact, text only, in the channel |
| Feature | 13:00 | 14:00 | 08:00 / 09:00 | The main post with banner (table below) |
| Quiz | 17:00 | 18:00 | 12:00 / 13:00 | Telegram quiz poll with explanation and a "challenge a friend" button |
| Vault talk | 19:00 | 19:00 | 14:00 | Discussion prompt in the group. Mon goals and Fri wins get a banner and pin |

Sparks, quizzes and Vault prompts rotate daily (30, 30 and 21 items). Edit the hours in `TIMETABLE` in `src/bot/content.js`.

**Channel features · @OrbitTitans_Intel**

| Day | Post | Art |
|---|---|---|
| Mon | Monday Orbit: one weekly focus and a "your move" | `monday` |
| Tue | Titan Academy: a 2-minute lesson, details folded in an expandable quote | `academy` |
| Wed | Safety Check: one habit that keeps scammers out | `safety` |
| Thu | Research Desk: how the desk thinks, with a member CTA | `research` |
| Fri | Community Pulse: banner plus a native poll | `pulse` |
| Sat | Titan Terms: one Web3 term in plain English | `terms` |
| Sun | Orbit Recap: links to every feature of the week, plus a share ask (a Start here intro if there is nothing to recap yet) | `recap` / `start` |

Every channel post carries **↗ Share** (links to the post itself), **💬 Discuss in the Vault** and **♛ Join OrbitTitans** (a deep link tagged with the post type, so you can see which posts bring people in). Content rotates by week, so each list runs 6 to 12 weeks before repeating. Market-flavoured posts end with "Education only. Not financial advice."

**Your own posts.** Send the bot any text (formatting, links and emoji are kept). It replies with a preview on a banner and buttons: **Art ↻** cycles the banner, **Publish now**, **Next slot** (replaces the next evergreen post; the Friday poll and Sunday recap always run) or **Discard**. Posts longer than a photo caption (1,024 characters) go out with the banner as a large preview above the text.

**Vault group · @OrbitVault_web**

- One welcome card at a time: new members get a branded welcome with Rules, Channel and bot buttons; the previous welcome and the join/leave notices are tidied away.
- A daily Vault talk prompt at 19:00 UK, with Monday "Weekly goals" and Friday "Wins & lessons" threads (banner, pinned silently).
- `/rules`, `/links`, `/invite` in the group.
- Light anti-spam: links from people who joined less than 24 hours ago are removed.

**Bot · @ObritTitansBot**

- `/start` card with Memberships, Free channel, The Vault, Invite friends, Help. Everything edits in place, no chat clutter.
- Memberships: Scout ★250, Pro ★750, Council ★2,500 as 30-day **Telegram Stars subscriptions** (`createInvoiceLink` with `subscription_period`). The site's `tier_*` buttons open the right tier directly.
- After payment: a welcome, personal **join-request** links to the private chats (the bot approves only active members, so a forwarded link is useless), a thank-you to the inviter and a ping to admins. `/subscription` gives a fresh link any time. Anyone added to a paid chat without a membership is removed. Upgrading cancels the lower subscription automatically; buying a lower tier than your current one is blocked. Renewals are recorded silently; lapsed members are removed a day after expiry with a kind note and a renew button.
- Referrals: `/invite` gives a personal link (`?start=ref_<code>`), a share button and live counts. Each friend's first membership payment gives the inviter **+7 days** of access (stacking, kept until they join if they are not a member yet). The site's `?ref=CODE` already passes through.
- `/paysupport` and `/terms` (required by Telegram for Stars payments), `/subscription`, `/support <message>` (forwarded to admins, who answer with `/reply <id> <text>`), `/rules`, `/help`.

**Admin tools** (shown only in admins' own chat with the bot): `/schedule`, `/preview [kind]`, `/postnow`, `/stats`, `/reply`, `/refund`, `/launch`, and `/setmembers` / `/setcouncil` inside a private group.

## Setup (about 10 minutes)

The D1 database `orbittitans-bot` already exists with its tables, and `wrangler.jsonc` points at it.

1. **Secrets.** In Cloudflare: *Workers & Pages → orbittitans-web → Settings → Variables and Secrets*, add two **Secrets**:
   - `MY_BOT_TOKEN`: the token from @BotFather (already added). `TELEGRAM_BOT_TOKEN` also works.
   - `TELEGRAM_WEBHOOK_SECRET`: any long random string (letters, digits, `_` and `-` only, up to 256 characters).

   Or from a terminal: `npx wrangler secret put TELEGRAM_WEBHOOK_SECRET`.
2. **Deploy.** Merge this PR. Workers Builds deploys it.
3. **Make the bot an admin** in the channel (change info, post, edit, delete messages) and in the Vault (change info, delete messages, ban users, pin messages, invite users).
4. **Group privacy off** so the anti-spam can see links: @BotFather → `/mybots` → ObritTitansBot → Bot Settings → Group Privacy → Turn off.
5. **Run setup.** Open `https://orbittitans-web.jazzfb645.workers.dev/api/telegram/setup?key=<TELEGRAM_WEBHOOK_SECRET>`. It sets the webhook, every command menu, descriptions, the menu button and suggested admin rights, and returns `getWebhookInfo`. Safe to run again any time.
6. **Claim admin.** Within an hour of step 5, send `/claim` to the bot. You become admin and get the admin command menu. (Or put your id from `/whoami` in `ADMIN_IDS` in `wrangler.jsonc`.)
7. **Bot picture.** In @BotFather → Edit Bot → Edit Description Picture, upload `public/assets/tg/botintro.jpg` (640×360). The profile photo is `brand/telegram-avatar.png`.
8. **Paid chats.** Create a private group (no public link) for members, add the bot as admin with **Invite users** and **Ban users**, and send `/setmembers` inside it. For a separate Council room, do the same and send `/setcouncil`. Until a group is linked, the bot tells new members that access is being set up and pings you. (`MEMBERS_CHAT_ID` and `COUNCIL_CHAT_ID` in `wrangler.jsonc` still work and take priority.)
10. **Test a purchase.** Buy Scout yourself from the bot, check you get the invite, then send `/refund <your id>` to get the Stars back and cancel.

9. **Launch the chats.** Send `/launch` to the bot. It sets the channel and Vault descriptions, then posts and pins a welcome message in each with buttons. The bot needs **Change info** and **Pin messages** in both chats. `/launch again` repeats it.

11. **After updating:** open the setup link once more so Telegram sends join requests to the bot and the new commands appear.

Check it: `/api/health` shows `"bot": true, "webhook_secret": true, "db": true`. Send `/preview` to the bot to see tomorrow's post.

## Members hub (premium)

Members open everything from **🏛 Members hub** in the bot (`/hub`). Every screen re-checks the member's tier, and locked rooms show 🔒 with an upgrade button.

| Room | Tier | Members use | Admins use |
|---|---|---|---|
| 🎓 Titan Academy | Scout (Foundations), Pro (DeFi, Security) | `/academy`: 18 short lessons with a quiz each, progress, and a share card when a track is done | nothing to do |
| 📊 Research desk | Pro | `/research`: archive of desk notes | `/note Title` then the body on the next lines. The members group gets a short teaser with a "Read the full note" button, and Pro+ members get a DM. `/brief text` queues Monday's 09:00 members briefing (otherwise an evergreen weekly framework posts). |
| 🎙 Live events | AMA Scout, strategy Pro, roundtable Council | `/events`, RSVP button, `/ask id question` | `/event ama 2027-01-14 19:00 Title \| https://join-link` (UK time), `/questions id`, `/cancelevent id`. Reminders go out 24 hours and up to an hour before; the join link shows only to eligible members from an hour before. |
| 🧰 Web3 Toolkit | Pro | `/prices`, `/watch btc eth`, `/unwatch btc`, `/alert btc above 100000`, `/alerts` | nothing to do. Alerts are checked hourly (CoinGecko) and fire once. |
| ♛ Council desk | Council | `/request question` (up to 3 open), `/requests`, `/deals` | Requests arrive in your DMs with status buttons. `/answer id text`, `/requests` for all open ones, `/adddeal title \| details \| url \| code`, `/enddeal id`. |

Roundtable announcements go to the Council chat when one is linked with `/setcouncil`, otherwise to the members group.

## Command menus

`/api/telegram/setup` sets these automatically. Re-open the setup link after each deploy that adds commands. If you prefer BotFather (`/setcommands`), paste:

```
start - Main menu
members - Memberships and prices
hub - Members hub
academy - Titan Academy lessons
events - Live AMAs and sessions
research - Research desk notes (Pro)
prices - Watchlist prices (Pro)
alerts - Your price alerts (Pro)
request - Priority research request (Council)
invite - Your personal invite link
subscription - Your membership
support - Talk to the team
paysupport - Help with a payment
terms - Terms and privacy
rules - Community rules
help - What I can do
```

Group menu: `rules`, `links`, `invite`. Admin menu (admins only): the list above plus `schedule`, `preview`, `postnow`, `stats`, `launch`, `reply`, `refund`, `note`, `brief`, `event`, `questions`, `cancelevent`, `requests`, `answer`, `adddeal`, `enddeal`, `whoami`.

## Art

16 banners in `public/assets/tg/`, 1280×720 JPEG in the brand style (black, graphite, lime, crown mark, Unbounded / Inter Tight / JetBrains Mono). Edit `design/tg/banner.html` and run `npm run render:tg` (needs Playwright) to regenerate.

`monday` `academy` `safety` `research` `pulse` `terms` `recap` · `welcome` `goals` `wins` · `start` `members` `invite` · `announce` `live` · `botintro` (640×360)

## Change things

- Words: `src/bot/content.js` (library and weekly rhythm) and `src/bot/handlers.js` (bot replies).
- Times: `TIMETABLE` in `src/bot/content.js` (UK hours). The Worker runs hourly and checks it.
- Prices: `TIERS` in `src/bot/core.js`. Keep them in sync with the website.
- Tests: `npm test` runs the bot offline against a mocked Telegram and an in-memory database.
