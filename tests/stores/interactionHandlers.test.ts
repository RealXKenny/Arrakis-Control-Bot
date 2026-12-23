import type { ModalSubmitInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { execute } from "../../src/interaction-handlers/players/blueprints/blueprint-upload-modal.js";
import { getStoreSnapshot } from "../helpers/storeSnapshot.js";

describe("blueprint upload modal", () => {
  it("matches the linked pawn instead of an unrelated row with missing IDs", async () => {
    const attachment = {
      name: "base.json",
      url: "https://cdn.discordapp.com/attachments/1/2/base.json",
      size: 100,
    };
    const importBlueprint = vi.fn().mockResolvedValue({ message: "Imported" });
    const editReply = vi.fn().mockResolvedValue(undefined);

    await execute({
      id: "interaction-id",
      guildId: "guild-id",
      channelId: "channel-id",
      user: { id: "user-id", username: "user", tag: "user" },
      inGuild: () => false,
      member: null,
      client: {
        discordAdapter: {
          getCurrentPlayer: vi.fn().mockResolvedValue({
            linked: true,
            pawnId: "42",
            characterName: "Kenny",
            onlineStatus: "Offline",
          }),
        },
        duneApi: {
          call: vi.fn().mockResolvedValue({
            rows: [
              { characterName: "Unrelated", status: "Online" },
              { pawn_id: 42, characterName: "Kenny", status: "Offline", last_seen: new Date(Date.now() - 120_000).toISOString() },
            ],
          }),
          importBlueprint,
        },
        auditLogger: { blueprintImported: vi.fn().mockResolvedValue(undefined) },
      },
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply,
      fields: {
        getUploadedFiles: () => ({ size: 1, first: () => attachment }),
      },
    } as unknown as ModalSubmitInteraction);

    expect(importBlueprint).toHaveBeenCalledWith("42", attachment);
    expect(editReply).toHaveBeenLastCalledWith("Imported");
  });

  it("uses a later valid offline timestamp when an earlier field is malformed", async () => {
    const importBlueprint = vi.fn().mockResolvedValue({ message: "Imported" });

    await execute({
      id: "interaction-id",
      guildId: "guild-id",
      channelId: "channel-id",
      user: { id: "user-id", username: "user", tag: "user" },
      inGuild: () => false,
      member: null,
      client: {
        discordAdapter: {
          getCurrentPlayer: vi.fn().mockResolvedValue({ linked: true, pawnId: 42, characterName: "Kenny", onlineStatus: "Offline", lastLogoutTime: "invalid" }),
        },
        duneApi: {
          call: vi.fn().mockResolvedValue({ rows: [{ pawnId: 42, status: "Offline", last_seen: new Date(Date.now() - 120_000).toISOString() }] }),
          importBlueprint,
        },
        auditLogger: { blueprintImported: vi.fn().mockResolvedValue(undefined) },
      },
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      fields: {
        getUploadedFiles: () => ({ size: 1, first: () => ({ name: "base.json", url: "https://cdn.discordapp.com/attachments/1/2/base.json", size: 100 }) }),
      },
    } as unknown as ModalSubmitInteraction);

    expect(importBlueprint).toHaveBeenCalledOnce();
  });
});

describe("Sapphire interaction-handler store", () => {
  it("discovers the feature handlers and system fallbacks without a gateway login", async () => {
    const { handlers } = await getStoreSnapshot();
    expect(handlers).toEqual(
      expect.arrayContaining([
        "honeypot-status-button",
        "honeypot-unban-button",
        "new-account-review-button",
        "ban-appeal-button",
        "ban-appeal-modal",
        "ban-appeal-review-button",
        "voice-button",
        "music-button",
        "music-modal",
        "voice-member-menu",
        "voice-close-button",
        "voice-modal",
        "blueprint-upload-button",
        "help-page-button",
        "help-search-button",
        "help-search-modal",
        "market-page-button",
        "leaderboard-page-button",
        "giveaway-enter-button",
        "lfg-button",
        "player-link-button",
        "player-unlink-button",
        "player-switch-button",
        "player-switch-modal",
        "player-switch-unlink-button",
        "player-verify-button",
        "ticket-assistant-handoff-button",
        "ticket-claim-button",
        "ticket-close-button",
        "ticket-open-button",
        "ticket-review-button",
        "ticket-unclaim-button",
        "self-assignable-roles-menu",
        "self-roles-mine-button",
        "self-roles-clear-button",
        "help-category-menu",
        "market-category-menu",
        "ticket-category-menu",
        "blueprint-upload-modal",
        "player-link-modal",
        "player-verify-modal",
        "ticket-create-modal",
        "ticket-review-modal",
        "unavailable-component",
        "unavailable-modal",
        "bot-control-button",
        "bot-control-menu",
        "staff-application-button",
        "staff-application-modal",
        "suggestion-staff-button",
        "suggestion-status-button",
        "suggestion-tool-button",
        "suggestion-feature-menu",
        "storm-alert-button",
        "chat-feedback-button",
        "chat-reset-button",
        "storm-reminders-button",
        "storm-reminders-menu",
        "reboot-alert-button",
        "spice-alert-button",
        "reminder-snooze-button",
        "translate-post-button",
        "translate-announcement-button",
        "translate-release-button",
        "event-rsvp-button",
        "event-check-in-button",
        "system-restore-button",
        "system-restore-modal",
        "player-report-combat-button",
        "player-report-verdict-button",
        "player-report-verdict-modal",
        "upkeep-alerts-button",
        "dm-fallback-button",
        "base-import-button",
        "base-import-modal",
        "supporter-role-remove-button",
        "welcome-dm-button",
        "trade-button",
        "friend-alert-button",
        "poll-vote-button",
        "game-broadcast-button",
      ]),
    );
    expect(handlers).toHaveLength(88);
  });
});
