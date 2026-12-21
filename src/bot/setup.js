// One-time (and repeatable) bot setup: webhook, commands, descriptions.
// Open https://<site>/api/telegram/setup?key=<TELEGRAM_WEBHOOK_SECRET> after deploying.
import { adminIds, api, db, now } from "./core.js";

const PRIVATE_COMMANDS = [
  { command: "start", description: "Main menu" },
  { command: "members", description: "Memberships and prices" },
  { command: "hub", description: "Members hub" },
  { command: "academy", description: "Titan Academy lessons" },
  { command: "events", description: "Live AMAs and sessions" },
  { command: "research", description: "Research desk notes (Pro)" },
  { command: "prices", description: "Watchlist prices (Pro)" },
  { command: "alerts", description: "Your price alerts (Pro)" },
  { command: "request", description: "Priority research request (Council)" },
  { command: "scan", description: "Token red-flag scan (NFA)" },
  { command: "suggest", description: "Suggest a project for Project Watch" },
  { command: "orbit", description: "The Orbit community forum" },
  { command: "invite", description: "Your personal invite link" },
  { command: "subscription", description: "Your membership" },
  { command: "support", description: "Talk to the team" },
  { command: "paysupport", description: "Help with a payment" },
  { command: "terms", description: "Terms and privacy" },
  { command: "rules", description: "Community rules" },
  { command: "help", description: "What I can do" },
];
// Admins see their tools on top of the normal menu, only in their own chat with the bot.
export const ADMIN_COMMANDS = [
  ...PRIVATE_COMMANDS,
  { command: "schedule", description: "Admin: weekly rhythm and queue" },
  { command: "preview", description: "Admin: preview tomorrow's post" },
  { command: "postnow", description: "Admin: publish today's slot now" },
  { command: "stats", description: "Admin: members, Stars and referrals" },
  { command: "launch", description: "Admin: set descriptions, pin welcomes" },
  { command: "reply", description: "Admin: answer a support message" },
  { command: "refund", description: "Admin: refund and cancel a membership" },
  { command: "note", description: "Admin: publish a research note" },
  { command: "brief", description: "Admin: queue Monday's members briefing" },
  { command: "event", description: "Admin: schedule a live event" },
  { command: "questions", description: "Admin: questions sent for an event" },
  { command: "cancelevent", description: "Admin: cancel an event" },
  { command: "requests", description: "Admin: open Council requests" },
  { command: "answer", description: "Admin: answer a Council request" },
  { command: "adddeal", description: "Admin: add a partner deal" },
  { command: "enddeal", description: "Admin: end a partner deal" },
  { command: "whoami", description: "Show your Telegram id" },
];
const GROUP_COMMANDS = [
  { command: "rules", description: "Vault rules" },
  { command: "links", description: "Channel, bot and website" },
  { command: "invite", description: "Get your invite link" },
];

export async function setAdminCommands(env, ids) {
  for (const id of ids) await api(env, "setMyCommands", { commands: ADMIN_COMMANDS, scope: { type: "chat", chat_id: id } });
}

export async function setup(env, c, origin) {
  const results = {};
  results.webhook = await api(env, "setWebhook", {
    url: `${origin}/api/telegram`,
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query", "pre_checkout_query", "chat_join_request"],
    max_connections: 20,
  });
  results.commands = await api(env, "setMyCommands", { commands: PRIVATE_COMMANDS, scope: { type: "all_private_chats" } });
  results.groupCommands = await api(env, "setMyCommands", { commands: GROUP_COMMANDS, scope: { type: "all_group_chats" } });
  // The default list covers clients that ignore scopes.
  results.defaultCommands = await api(env, "setMyCommands", { commands: PRIVATE_COMMANDS });
  await setAdminCommands(env, await adminIds(env, c));
  results.description = await api(env, "setMyDescription", {
    description: "OrbitTitans ♛ Web3 intelligence on Telegram.\n\nDeep research, a crypto academy and a community of serious builders. Free channel and Vault, plus memberships paid in Telegram Stars.\n\nTap Start to enter the orbit.",
  });
  results.shortDescription = await api(env, "setMyShortDescription", {
    short_description: "Web3 research, academy and community. Free channel, Vault group and Stars memberships.",
  });
  // Shown as the bot's menu button and suggested admin rights when it is added to chats.
  results.menuButton = await api(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "♛ Member", web_app: { url: `${origin}/member` } } });
  results.groupRights = await api(env, "setMyDefaultAdministratorRights", {
    rights: { is_anonymous: false, can_manage_chat: true, can_delete_messages: true, can_manage_video_chats: false, can_restrict_members: true, can_promote_members: false, can_change_info: true, can_invite_users: true, can_pin_messages: true, can_post_stories: false, can_edit_stories: false, can_delete_stories: false },
  });
  results.channelRights = await api(env, "setMyDefaultAdministratorRights", {
    for_channels: true,
    rights: { is_anonymous: false, can_manage_chat: true, can_delete_messages: true, can_manage_video_chats: false, can_restrict_members: false, can_promote_members: false, can_change_info: true, can_invite_users: true, can_post_messages: true, can_edit_messages: true, can_post_stories: false, can_edit_stories: false, can_delete_stories: false },
  });
  // Opens a one-hour window where the first person to send /claim becomes admin,
  // unless ADMIN_IDS is already set.
  if (env.DB && !c.admins.size && !(await db.get(env, "admins"))) {
    await db.set(env, "claim_open_until", now() + 3600);
    results.claim = "Open the bot and send /claim within the next hour to become admin.";
  }
  results.info = await api(env, "getWebhookInfo");
  return results;
}
