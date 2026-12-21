import type { Interaction } from "discord.js";

const BUTTON_IDS = [
  "honeypot:status",
  "music:lyrics", "music:request", "music:now", "music:queue", "music:pause", "music:resume", "music:skip",
  "music:volume", "music:clear", "music:stop", "music:cancel", "music-confirm:stop", "music-confirm:clear",
  "voice:rename", "voice:limit", "voice:lock", "voice:unlock", "voice:hide", "voice:show",
  "voice:permit", "voice:reject", "voice:kick", "voice:delete",
  "voice:info", "voice:reset",
  "blueprint-upload",
  "base-import",
  "player-link",
  "player-unlink",
  "player-switch",
  "player-switch-unlink",
  "player-verify",
  "ticket-claim",
  "ticket-close",
  "ticket-open",
  "ticket-review",
  "ticket-unclaim",
  "bot-control:status", "bot-control:refresh-panels", "bot-control:reload", "bot-control:resync",
  "bot-control:restart", "bot-control:restart-confirm", "bot-control:cancel", "bot-control:duplicate-threads",
  "bot-control:stats", "bot-control:diagnostics", "bot-control:community",
  "bot-control:server", "bot-control:services", "bot-control:health", "bot-control:backups", "bot-control:create-backup",
  "bot-control:server-start", "bot-control:server-restart", "bot-control:server-stop",
  "staff-application:open",
  "suggestion-summary", "suggestion-similar",
  "storm:alerts",
  "storm:reminders",
  "storm:reminders:off",
  "upkeep-alerts:off",
  "notify:open",
  "translate-post", "translate-announcement",
  "self-roles:mine", "self-roles:clear",
  "supporter-role:remove",
  "friends:pause",
] as const;
const BUTTON_PREFIXES = ["chat:reset:", "ban-appeal:", "ban-appeal-review:", "voice-kick-page:", "voice-reset:", "voice-close:", "voice-cancel:", "help-page:", "help-search:", "market-page:", "leaderboard-page:", "ticket-claim:", "ticket-assistant:handoff:", "ticket-review:", "ticket-unclaim:", "staff-application:accept:", "staff-application:deny:", "suggestion-status:", "reminder-snooze:", "translate-release:", "honeypot-unban:", "giveaway-enter:", "lfg-join:", "lfg-leave:", "lfg-close:", "event-rsvp:", "event-checkin:", "system-restore:", "player-report:combat:", "player-report:verdict:", "bot-control:confirm:", "notify:set:", "bank-pay:", "trade-confirm:", "trade-accept:", "trade-cancel:", "new-account:approve:", "new-account:kick:", "friends:mute:", "dm-fallback:off:", "dm-fallback:set:", "game-broadcast:send:", "game-broadcast:cancel:"] as const;
const MENU_IDS = ["self-assignable-roles", "ticket-category", "bot-control:panel", "storm:reminders:pick"] as const;
const MENU_PREFIXES = ["self-assignable-roles:", "voice-member:", "help-category:", "market-category:", "suggestion-feature:"] as const;
const MODAL_IDS = [
  "music-edit:request", "music-edit:volume",
  "blueprint-upload-modal",
  "base-import-modal",
  "player-link-modal",
  "player-verify-modal",
  "player-switch-modal",
  "ticket-create-modal",
  "ticket-review-modal",
] as const;
const MODAL_PREFIXES = ["voice-edit:", "ticket-create-modal:", "ticket-review-modal:", "staff-application:submit", "staff-application-review:", "system-restore:", "player-report-verdict-modal:", "ban-appeal-modal:", "help-search-modal:"] as const;

function matchesCustomId(customId: string, exactId: string, prefix?: string): boolean {
  return customId === exactId || Boolean(prefix && customId.startsWith(prefix));
}

function isKnownComponentInteraction(interaction: Interaction): boolean {
  if (interaction.isButton()) {
    if (/^music:lyrics:[\w-]{1,36}:\d{1,3}$/.test(interaction.customId)) return true;
    return BUTTON_IDS.includes(interaction.customId as (typeof BUTTON_IDS)[number]) || BUTTON_PREFIXES.some((prefix) => interaction.customId.startsWith(prefix));
  }

  if (interaction.isAnySelectMenu()) {
    return MENU_IDS.includes(interaction.customId as (typeof MENU_IDS)[number]) || MENU_PREFIXES.some((prefix) => interaction.customId.startsWith(prefix));
  }

  if (interaction.isModalSubmit()) {
    return MODAL_IDS.includes(interaction.customId as (typeof MODAL_IDS)[number]) || MODAL_PREFIXES.some((prefix) => interaction.customId.startsWith(prefix));
  }

  return false;
}

export { BUTTON_IDS, BUTTON_PREFIXES, isKnownComponentInteraction, matchesCustomId, MENU_IDS, MENU_PREFIXES };
