import type { TradePriceStorage } from "../infrastructure/database/market/TradePriceRepository.js";
import type { PanelStorage } from "../infrastructure/database/panels/PanelRepository.js";
import type { ReleaseAnnouncementStorage } from "../infrastructure/database/releases/ReleaseAnnouncementRepository.js";
import type { DashboardChangelogClient } from "../infrastructure/http/dashboard/DashboardChangelogClient.js";
import { isPrimaryShard } from "../shared/process/shardIdentity.js";
import { installInteractionLocalization } from "../support/i18n/localizeInteractions.js";
import "@sapphire/plugin-subcommands/register";

import path from "node:path";
import { SapphireClient, ApplicationCommandRegistries, RegisterBehavior } from "@sapphire/framework";
import type { ClientOptions } from "discord.js";
import type { HoneypotService } from "../modules/moderation/honeypot/HoneypotService.js";
import type { DiscordGameChatBridge } from "../modules/chat/DiscordGameChatBridge.js";
import type { VoiceService } from "../modules/voice/VoiceService.js";
import type { MusicService } from "../modules/music/MusicService.js";
import type { LevelingService } from "../modules/community/leveling/LevelingService.js";
import type { StaffApplicationService } from "../modules/community/applications/StaffApplicationService.js";
import type { SuggestionService } from "../modules/community/suggestions/SuggestionService.js";
import type { MessageArchiveService } from "../modules/audit/MessageArchiveService.js";
import type { TicketAssistantService } from "../modules/tickets/assistant/TicketAssistantService.js";
import type { ChatbotService } from "../modules/community/chatbot/ChatbotService.js";
import type { ReminderService } from "../modules/community/reminders/ReminderService.js";
import type { GiveawayService } from "../modules/community/giveaways/GiveawayService.js";
import type { SelfRoleService } from "../modules/community/roles/SelfRoleService.js";
import type { StickyMessageService } from "../modules/community/sticky/StickyMessageService.js";
import type { GuideForumService } from "../modules/community/guides/GuideForumService.js";
import type { PatchNotesService } from "../modules/updates/patch-notes/PatchNotesService.js";

import type { ConvoyClient } from "../infrastructure/http/convoy/ConvoyClient.js";
import type { DiscordAdapterClient } from "../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import type { DuneApi } from "../infrastructure/http/dune-console/DuneApi.js";
import type { RuntimeMonitor } from "../modules/system/RuntimeMonitor.js";
import type { BotModuleSwitches } from "../modules/system/BotModuleSwitches.js";
import type { TicketRepository } from "../infrastructure/database/tickets/TicketRepository.js";
import type { RateLimiter } from "../infrastructure/rate-limit/InMemoryRateLimiter.js";
import type { DonationPanelConfig } from "../infrastructure/config/donations.js";
import type { ServerSettingsPanelConfig, TradeRatesPanelConfig } from "../infrastructure/config/communityPanels.js";
import type { DiscordAuditLogger } from "../modules/audit/DiscordAuditLogger.js";

import type { ReleaseTextTranslator } from "../modules/changelog/releaseTranslation.js";
import type { AiMessageTranslator } from "../modules/community/translation/aiMessageTranslator.js";
import { installPanelMessages } from "../shared/discord/panelMessages.js";

const PIECES_DIRECTORY = path.join(import.meta.dirname, "..");

type ArrakisClientOptions = ClientOptions & { baseUserDirectory?: string };

class ArrakisClient extends SapphireClient {
  public dashboardChangelog?: DashboardChangelogClient;
  public releaseTranslator?: ReleaseTextTranslator;
  public messageTranslator?: AiMessageTranslator;
  public panelStorage?: PanelStorage;
  public tradePrices?: TradePriceStorage;
  public releaseAnnouncements?: ReleaseAnnouncementStorage;
  public honeypot?: HoneypotService;
  public music?: MusicService;
  public leveling?: LevelingService;
  public staffApplications?: StaffApplicationService;
  public suggestions?: SuggestionService;
  public chatbot?: ChatbotService;
  public ticketAssistant?: TicketAssistantService;
  public reminders?: ReminderService;
  public giveaways?: GiveawayService;
  public selfRoles?: SelfRoleService;
  public stickyMessages?: StickyMessageService;
  public guideForums?: GuideForumService;
  public patchNotes?: PatchNotesService;
  public messageArchive?: MessageArchiveService;
  public voiceRooms?: VoiceService;
  public chatBridge?: DiscordGameChatBridge;
  public duneApi!: DuneApi;
  public convoyApi: ConvoyClient | null = null;
  public discordAdapter: DiscordAdapterClient | null = null;
  public discordAdapterLinkPanelChannelId?: string;
  public discordAdapterBlueprintPanelChannelId?: string;
  public baseImportPanelChannelId?: string;
  public discordRolePanelChannelId?: string;
  public discordVerifyChannelId?: string;
  public discordRulesChannelId?: string;
  public discordServerInfoChannelId?: string;
  public discordFaqPanelChannelId?: string;
  public discordWelcomePanelChannelId?: string;
  public donationPanel?: DonationPanelConfig;
  public serverSettingsPanel?: ServerSettingsPanelConfig;
  public tradeRatesPanel?: TradeRatesPanelConfig;
  public tradeRatesInterval?: NodeJS.Timeout;
  public duplicateThreadCheckTimer?: NodeJS.Timeout;
  public discordAnnouncementChannelId?: string;
  public discordTicketPanelChannelId?: string;
  public discordBotControlChannelId?: string;
  public discordTicketCategoryId?: string;
  public discordTicketTranscriptChannelId?: string;
  public versionAnnouncementIntervalMinutes?: number;
  public auditLogger!: DiscordAuditLogger;
  public auditLogInterval?: NodeJS.Timeout;
  public versionAnnouncementInterval?: NodeJS.Timeout;
  public stormAnnouncementInterval?: NodeJS.Timeout;
  public leaderboardPanelInterval?: NodeJS.Timeout;
  public playerActivityInterval?: NodeJS.Timeout;
  public statCountersInterval?: NodeJS.Timeout;
  public mapStatusLogInterval?: NodeJS.Timeout;
  public stormCountdownInterval?: NodeJS.Timeout;
  public rebootAlertInterval?: NodeJS.Timeout;
  public spiceAlertInterval?: NodeJS.Timeout;
  public healthAlertInterval?: NodeJS.Timeout;
  public weeklyRecapInterval?: NodeJS.Timeout;
  public serverInfoRefreshInterval?: NodeJS.Timeout;
  public rulesRefreshInterval?: NodeJS.Timeout;
  public botControlStatsInterval?: NodeJS.Timeout;
  public runtimeMonitor?: RuntimeMonitor;
  public guildRosterPosts?: import("../modules/community/guild-roster/GuildRosterPosts.js").GuildRosterPosts;
  public moduleSwitches?: BotModuleSwitches;
  public presenceInterval?: NodeJS.Timeout;
  public interactionRateLimiter!: RateLimiter;
  public tickets: TicketRepository | null = null;
  public allowedGuildIds: readonly string[] = [];

  public constructor(options: ArrakisClientOptions) {
    const { baseUserDirectory = PIECES_DIRECTORY, ...clientOptions } = options;

    // Dev note: Replies speak the member's Discord language; the spice must flow in every language Discord speaks.
    installInteractionLocalization();
    installPanelMessages();
    ApplicationCommandRegistries.setDefaultBehaviorWhenNotIdentical(isPrimaryShard() ? RegisterBehavior.BulkOverwrite : RegisterBehavior.Overwrite);

    super({
      ...clientOptions,
      baseUserDirectory,
      defaultPrefix: null,
      loadMessageCommandListeners: false,
    });

    this.stores.get("commands").registerPath(path.join(baseUserDirectory, "commands"));
    this.stores.get("interaction-handlers").registerPath(path.join(baseUserDirectory, "interaction-handlers"));
    this.stores.get("listeners").registerPath(path.join(baseUserDirectory, "listeners"));
    this.stores.get("preconditions").registerPath(path.join(baseUserDirectory, "preconditions"));
  }
}

export { ArrakisClient };
