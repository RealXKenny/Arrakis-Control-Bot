import { MessageFlags, escapeMarkdown, type AutocompleteInteraction, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { FriendStorage } from "../../../infrastructure/database/friends/FriendRepository.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { findLinkedCharacter } from "../../moderation/game-ban/linkedCharacterBan.js";
import { FRIEND_MUTE_PREFIX, FRIEND_PAUSE_ID, FriendDirectory, MAX_FOLLOWS, findPlayer, friendChoices, readOnlineKeys } from "./friendAlerts.js";

const TITLE = "## Friends";

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

const bold = (name: string): string => `**${escapeMarkdown(name)}**`;

/** One directory copy per process for every member's autocomplete and `/friends add`. */
let directory: FriendDirectory | null = null;
function friendDirectory(interaction: ChatInputCommandInteraction | AutocompleteInteraction): FriendDirectory {
  directory ??= new FriendDirectory(() => interaction.client.duneApi);
  return directory;
}

/** The community server: the interaction's own, else the first allowed guild (buttons in DMs have none). */
function guildOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction | ButtonInteraction): string | null {
  return interaction.guildId ?? interaction.client.allowedGuildIds?.[0] ?? null;
}

/** Text for one `/friends add` outcome. Exported for tests. */
function addedText(result: Awaited<ReturnType<FriendStorage["follow"]>>, name: string): { body: string; color: number } {
  switch (result.kind) {
    case "added":
      return { body: `You now follow ${bold(result.follow.playerName)}. You get a DM when they log into the game.`, color: PANEL_COLORS.success };
    case "exists":
      return result.unmuted
        ? { body: `Alerts for ${bold(result.follow.playerName)} are on again.`, color: PANEL_COLORS.success }
        : { body: `You already follow ${bold(result.follow.playerName)}.`, color: PANEL_COLORS.info };
    case "limit":
      return { body: `You follow ${MAX_FOLLOWS} players, the most allowed. Remove one with /friends remove first.`, color: PANEL_COLORS.warning };
    case "hidden":
      return { body: `${bold(name)} has chosen not to be followed.`, color: PANEL_COLORS.warning };
  }
}

/** The `/friends list` body. Exported for tests. */
function listText(follows: Awaited<ReturnType<FriendStorage["list"]>>, alertsOn: boolean, hidden: boolean): string {
  const lines = follows.length
    ? [`You follow ${follows.length} of ${MAX_FOLLOWS} players:`, ...follows.map((follow) => (follow.muted ? `- ${bold(follow.playerName)} (muted)` : `- ${bold(follow.playerName)}`))]
    : ["You don't follow anyone yet. Add a friend with /friends add."];
  if (!alertsOn) lines.push("", "Friend alerts are paused. Turn them on with /friends alerts.");
  if (hidden) lines.push("", "Your character is hidden: nobody can follow you. Undo it with /friends show.");
  return lines.join("\n");
}

/** The `/friends online` body (#217): the followed characters who are in game now. Exported for tests. */
function onlineText(follows: Awaited<ReturnType<FriendStorage["list"]>>, online: ReadonlySet<string>): string {
  if (!follows.length) return "You don't follow anyone yet. Add a friend with /friends add.";
  const here = follows.filter((follow) => online.has(follow.playerKey));
  if (!here.length) return "None of your friends are in game right now.";
  return [`${here.length} of your ${follows.length} friends are in game:`, ...here.map((follow) => `🟢 ${bold(follow.playerName)}`)].join("\n");
}

/** The `/friends hide` answer: one line per fact, so each translates on its own. Exported for tests. */
function hiddenText(characterName: string | null, removed: number): string {
  const lines = [characterName ? `Nobody can follow ${bold(characterName)} now. Undo it with /friends show.` : "Nobody can follow your character now. Undo it with /friends show."];
  if (removed === 1) lines.push("1 member no longer follows it.");
  else if (removed > 1) lines.push(`${removed} members no longer follow it.`);
  return lines.join("\n");
}

/**
 * `/friends` (#67): add, remove and list followed players, pause all alerts, and hide or show your own character.
 * Always private. The friend list lives in the bot's PostgreSQL; who is online comes from the Console.
 */
async function runFriendsCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const storage = interaction.client.friends;
  const guildId = guildOf(interaction);
  if (!storage || !guildId) {
    await interaction.reply({ ...reply("Friend alerts are not set up on this bot (they need `DATABASE_URL`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;
  const sub = interaction.options.getSubcommand(true);
  try {
    if (sub === "add") {
      const typed = interaction.options.getString("player", true);
      const found = findPlayer(await friendDirectory(interaction).all(), typed);
      if (found.kind !== "found") {
        await interaction.editReply(reply(found.kind === "ambiguous"
          ? `${found.count} characters are called ${bold(typed.trim())}. Pick one from the suggestions while you type.`
          : `No character called ${bold(typed.trim())} was found. Pick one from the suggestions while you type.`, PANEL_COLORS.warning));
        return;
      }
      const { body, color } = addedText(await storage.follow(guildId, userId, found.player, MAX_FOLLOWS), found.player.name);
      await interaction.editReply(reply(body, color));
      return;
    }
    if (sub === "remove") {
      const removed = await storage.unfollow(guildId, userId, interaction.options.getString("player", true).trim());
      await interaction.editReply(reply(removed ? `You no longer follow ${bold(removed)}.` : "You don't follow that player. /friends list shows who you follow.", removed ? PANEL_COLORS.success : PANEL_COLORS.warning));
      return;
    }
    if (sub === "list") {
      const [follows, alertsOn, hidden] = await Promise.all([storage.list(guildId, userId), storage.alertsOn(guildId, userId), storage.isHidden(guildId, userId)]);
      await interaction.editReply(reply(listText(follows, alertsOn, hidden), PANEL_COLORS.info));
      return;
    }
    if (sub === "online") {
      const [follows, online] = await Promise.all([storage.list(guildId, userId), readOnlineKeys(interaction.client.duneApi)]);
      await interaction.editReply(reply(onlineText(follows, online), PANEL_COLORS.info));
      return;
    }
    if (sub === "alerts") {
      const on = interaction.options.getString("state", true) === "on";
      await storage.setAlerts(guildId, userId, on);
      await interaction.editReply(reply(on ? "Friend alerts are on." : "Friend alerts are paused. Nobody is unfollowed; turn them back on with /friends alerts.", PANEL_COLORS.success));
      return;
    }
    if (sub === "show") {
      const shown = await storage.show(guildId, userId);
      await interaction.editReply(reply(shown ? "Members can follow your character again." : "Your character is not hidden, so members can already follow it.", PANEL_COLORS.success));
      return;
    }
    // hide: the member's own linked character, found the same way /moderation ban finds it.
    const lookup = await findLinkedCharacter(interaction.client.discordAdapter, userId, "friends-hide");
    if (lookup.status !== "linked") {
      await interaction.editReply(reply(lookup.status === "not-linked"
        ? "Link your game character first, so the bot knows which character to hide."
        : "Your character can't be looked up right now. Please try again shortly.", PANEL_COLORS.warning));
      return;
    }
    const removed = await storage.hide(guildId, userId, [lookup.playerId]);
    await interaction.editReply(reply(hiddenText(lookup.characterName, removed), PANEL_COLORS.success));
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "PLAYERS").warn(`Unable to run /friends ${sub}.`, error);
    await interaction.editReply(reply("Friend alerts are unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

/** `add` suggests every character the server knows; `remove` suggests the member's own follows. A failure answers none. */
async function friendsAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const storage = interaction.client.friends;
  const guildId = guildOf(interaction);
  if (!storage || !guildId) {
    await interaction.respond([]);
    return;
  }
  const typed = String(interaction.options.getFocused());
  try {
    if (interaction.options.getSubcommand(false) === "remove") {
      const follows = await storage.list(guildId, interaction.user.id);
      const needle = typed.trim().toLowerCase();
      await interaction.respond(follows
        .filter((follow) => follow.playerName.toLowerCase().includes(needle))
        .slice(0, 25)
        .map((follow) => ({ name: follow.playerName.slice(0, 100), value: follow.playerKey })));
      return;
    }
    await interaction.respond(friendChoices(await friendDirectory(interaction).all(), typed));
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "PLAYERS").debug("Friend autocomplete failed.", error);
    await interaction.respond([]).catch(() => undefined);
  }
}

/**
 * The buttons on a friend alert DM: `friends:mute:<follow id>` mutes that follow, `friends:pause` pauses all alerts.
 * Both act only on the presser's own rows (the storage checks the user id), so a forwarded or guessed id does nothing.
 */
async function pressFriendAlertButton(interaction: ButtonInteraction): Promise<void> {
  const storage = interaction.client.friends;
  const guildId = guildOf(interaction);
  if (!storage || !guildId) {
    await interaction.reply({ content: "Friend alerts are not set up on this bot.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (interaction.customId === FRIEND_PAUSE_ID) {
      await storage.setAlerts(guildId, interaction.user.id, false);
      await interaction.editReply({ content: "Friend alerts are paused. Turn them back on with /friends alerts.", allowedMentions: { parse: [] } });
      return;
    }
    const followId = Number(interaction.customId.slice(FRIEND_MUTE_PREFIX.length));
    const name = Number.isSafeInteger(followId) && followId > 0 ? await storage.setMuted(guildId, interaction.user.id, followId, true) : null;
    await interaction.editReply({
      content: name ? `${bold(name)} is muted. Follow them again with /friends add to turn alerts back on.` : "You no longer follow that player.",
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "PLAYERS").warn("Unable to change a friend alert from its button.", error);
    await interaction.editReply({ content: "Friend alerts are unavailable right now. Please try again shortly.", allowedMentions: { parse: [] } });
  }
}

export { addedText, friendsAutocomplete, hiddenText, listText, onlineText, pressFriendAlertButton, runFriendsCommand };
