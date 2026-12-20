// /launch: sets the channel and Vault descriptions, then posts and pins a
// welcome message in each. Run once by an admin in a private chat with the bot.
import { api, db, kb, url, cb, t } from "./core.js";

export const CHANNEL_DESCRIPTION = (c) =>
  `♛ OrbitTitans · Intelligence for the next orbit.\n\n4 drops a day ⚡ tips, lessons, quizzes and research, timed for the UK and US.\n\n💬 @${c.group}\n♛ @${c.bot}\n\nShare it with one friend 🚀\nEducation only. Not financial advice.`;

export const GROUP_DESCRIPTION = (c) =>
  `♛ The Vault · where Titans talk.\n\nAsk anything. Share alpha you can back up. Build together.\nBe kind · No spam · Admins never DM first.\n\n📡 @${c.channel}\n♛ @${c.bot}`;

export const channelWelcome = (c) => ({
  caption: `⚡ <b>THE ORBIT IS OPEN</b> ♛

<b>Intelligence for the next orbit.</b>
No noise. No shilling. Just the Web3 knowledge that compounds, delivered right here.

<b>4 drops a day</b>
☀️ <b>Spark</b>  a one-line edge with your coffee
◆ <b>Feature</b>  lessons, safety, research, polls
🧠 <b>Quiz</b>  prove it, then challenge a friend
💬 <b>Vault talk</b>  the room gets loud at 7 PM UK

<b>Early Titans set the tone.</b> Turn on 🔔, jump into the Vault, and bring one friend who should be here.

<i>Education only. Not financial advice.</i>`,
  reply_markup: kb(
    [url("🚀 Share with a friend", t.share(t.channel(c), "This channel drops daily Web3 tips, lessons and quizzes. Join me in the orbit ♛"))],
    [url("💬 Join the Vault", t.group(c)), url("♛ Memberships", t.me(c, "ch_welcome"))],
    [url("🌐 Website", c.site)],
  ),
});

export const groupWelcome = (c) => ({
  caption: `⚡ <b>WELCOME TO THE VAULT</b> ♛

You found the room where Titans talk. Questions, wins, lessons and the odd hot take, all welcome.

<b>Your first 60 seconds</b>
1️⃣ Say hi and drop what you are into
2️⃣ Tap Rules (30 sec, promise)
3️⃣ Invite one friend who would love it here

<b>Every week</b>
🎯 Mon  goals thread
🏆 Fri  wins and lessons
💬 Daily  Vault talk, 7 PM UK

<b>Stay safe:</b> admins will <b>never</b> DM you first. Your seed phrase stays with you.

<i>Education only. Not financial advice.</i>`,
  reply_markup: kb(
    [cb("📜 Rules", "rules"), url("📡 Daily drops", t.channel(c))],
    [url("🤝 Invite a friend", t.me(c, "invite")), url("♛ Memberships", t.me(c, "vault"))],
  ),
});

async function postAndPin(env, chat, art, view, c) {
  const msg = await api(env, "sendPhoto", { chat_id: chat, photo: t.art(c, art), caption: view.caption, parse_mode: "HTML", reply_markup: view.reply_markup });
  const pinned = msg ? await api(env, "pinChatMessage", { chat_id: chat, message_id: msg.message_id, disable_notification: true }) : null;
  return { msg, pinned };
}

export async function launch(env, c, force) {
  if (!force && (await db.get(env, "launched"))) {
    return "Already launched. Send <code>/launch again</code> to set the descriptions and post fresh welcome messages.";
  }
  const channel = `@${c.channel}`;
  const group = `@${c.group}`;
  const tick = (ok) => (ok ? "✅" : "⚠️");
  const chDesc = await api(env, "setChatDescription", { chat_id: channel, description: CHANNEL_DESCRIPTION(c) });
  const grDesc = await api(env, "setChatDescription", { chat_id: group, description: GROUP_DESCRIPTION(c) });
  const ch = await postAndPin(env, channel, "start", channelWelcome(c), c);
  const gr = await postAndPin(env, group, "welcome", groupWelcome(c), c);
  if (ch.msg) {
    await db.run(env, "INSERT OR REPLACE INTO posts (slot, kind, title, chat, message_id, created_at) VALUES (?, 'intro', 'Welcome to OrbitTitans', ?, ?, strftime('%s','now'))", `launch:${Date.now()}`, channel, ch.msg.message_id);
    await db.set(env, "intro_posted", Math.floor(Date.now() / 1000));
  }
  if (ch.msg || gr.msg) await db.set(env, "launched", "1");
  const fix = !(chDesc && grDesc && ch.pinned && gr.pinned)
    ? "\n\nSomething was skipped. Make sure the bot is an admin in both chats with <b>Change info</b>, <b>Post/Send messages</b> and <b>Pin messages</b> turned on, then send <code>/launch again</code>."
    : "";
  return `<b>Launch</b>
${tick(chDesc)} Channel description
${tick(grDesc)} Vault description
${tick(ch.msg)} Channel welcome posted${ch.msg ? ` (<a href="${t.channel(c, ch.msg.message_id)}">open</a>)` : ""}
${tick(ch.pinned)} Channel welcome pinned
${tick(gr.msg)} Vault welcome posted
${tick(gr.pinned)} Vault welcome pinned${fix}`;
}
