// Premium router: wires every module into commands, callbacks, the hourly run and the Members Hub.
import { cb, kb, TIERS } from "../core.js";
import { context, has, need, say, edit, answer } from "./kit.js";
import academy from "./academy.js";
import research from "./research.js";
import events from "./events.js";
import toolkit from "./toolkit.js";
import council from "./council.js";

export const MODULES = [academy, research, events, toolkit, council];

// Returns true when a premium module handled the private-chat command.
export async function premiumCommand(env, c, m, command, arg) {
  const name = command.slice(1);
  if (name === "hub") {
    const ctx = await context(env, c, m.from);
    return !!(await say(ctx, m.chat.id, hubText(ctx), hubKeyboard(ctx)));
  }
  for (const mod of MODULES) {
    const cmd = mod.commands?.[name];
    if (cmd) {
      const ctx = await context(env, c, m.from);
      if (cmd.tier && !(await need(ctx, cmd.tier, m.chat.id))) return true;
      await cmd.run(ctx, m.chat.id, arg, m);
      return true;
    }
    const adm = mod.adminCommands?.[name];
    if (adm) {
      const ctx = await context(env, c, m.from);
      if (!ctx.admin) return false;
      await adm(ctx, m.chat.id, arg, m);
      return true;
    }
  }
  return false;
}

export async function premiumCallback(env, c, q) {
  const data = q.data || "";
  if (data === "hub") {
    const ctx = await context(env, c, q.from);
    await answer(ctx, q);
    await edit(ctx, q, hubText(ctx), hubKeyboard(ctx));
    return true;
  }
  const [prefix, ...parts] = data.split(":");
  const mod = MODULES.find((x) => x.callbacks?.prefix === prefix);
  if (!mod) return false;
  const ctx = await context(env, c, q.from);
  await mod.callbacks.run(ctx, q, parts);
  return true;
}

export async function premiumHourly(env, c, date, slot) {
  const results = {};
  for (const mod of MODULES) {
    if (!mod.hourly) continue;
    try {
      results[mod.name] = await mod.hourly(env, c, date, slot);
    } catch (err) {
      console.error(`premium ${mod.name} hourly failed`, err);
      results[mod.name] = { error: String(err) };
    }
  }
  return results;
}

function hubText(ctx) {
  const status = ctx.tier ? `You are a <b>${TIERS[ctx.tier].name}</b> member. ♛` : ctx.admin ? "Admin view: everything unlocked." : "Members see everything here. 🔒 shows what a membership unlocks.";
  return `🏛 <b>Members Hub</b>\n\n${status}\n\nPick a room:`;
}

function hubKeyboard(ctx) {
  const items = MODULES.filter((m) => m.hub).map((m) => {
    const open = has(ctx, m.hub.tier);
    return cb(`${open ? "" : "🔒 "}${m.hub.label}`, m.hub.data);
  });
  const rows = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return kb(...rows, ctx.tier || ctx.admin ? [] : [cb("♛ See memberships", "m:tiers")]);
}

export { need };
