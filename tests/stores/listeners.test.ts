import { describe, expect, it } from "vitest";

import { getStoreSnapshot } from "../helpers/storeSnapshot.js";

describe("Sapphire listener store", () => {
  it("discovers every Arrakis client and framework listener", async () => {
    const { listeners } = await getStoreSnapshot();
    expect(listeners).toEqual(
      expect.arrayContaining([
        "guildMemberAdd",
        "guildCreate",
        "guildMemberRemove",
        "selfRoleUpdate",
        "selfRoleDelete",
        "levelingMessages",
        "linkPreviewMessages",
        "stickyMessages",
        "verifiedRoleUpdate",
        "presenceAlerts",
        "suggestionMessages",
        "chatbotMessages",
        "ticketAssistantMessages",
        "chatbotMessageDelete",
        "chatbotMessageBulkDelete",
        "suggestionThreadCreate",
        "suggestionThreadUpdate",
        "suggestionThreadDelete",
        "honeypotMessages",
        "allowedLinkMessages",
        "allowedLinkEdits",
        "voiceStateUpdate",
        "musicRequest",
        "interactionCreate",
        "messageArchiveCreate",
        "messageArchiveUpdate",
        "messageArchiveDelete",
        "messageArchiveBulkDelete",
        "ready",
        "entryPointGuard",
        "commandDenied",
        "ClientError",
        "ClientWarn",
        "Invalidated",
        "ShardDisconnect",
        "ShardError",
        "ShardReady",
        "ShardReconnecting",
        "ShardResume",
        "AutocompleteError",
        "ChatInputCommandError",
        "InteractionHandlerError",
        "InteractionHandlerParseError",
        "ListenerError",
      ]),
    );
  });
});
