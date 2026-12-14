import type { PanelStorage } from "../infrastructure/database/panels/PanelRepository";
import type { ReleaseAnnouncementStorage } from "../infrastructure/database/releases/ReleaseAnnouncementRepository";
import type { DashboardChangelogClient } from "../infrastructure/http/dashboard/DashboardChangelogClient";
import type { DashboardAdventClient } from "../infrastructure/http/dashboard/DashboardAdventClient";
import type { DashboardRoadmapClient } from "../infrastructure/http/dashboard/DashboardRoadmapClient";
import type { DashboardWeeklyClient } from "../infrastructure/http/dashboard/DashboardWeeklyClient";
import type { DashboardHallOfFameClient } from "../infrastructure/http/dashboard/DashboardHallOfFameClient";
import type { DashboardFactionsClient } from "../infrastructure/http/dashboard/DashboardFactionsClient";
import type { DashboardSpiceClient } from "../infrastructure/http/dashboard/DashboardSpiceClient";
import type { DashboardServerConfigClient } from "../infrastructure/http/dashboard/DashboardServerConfigClient";
import type { DashboardEventsClient } from "../infrastructure/http/dashboard/DashboardEventsClient";
import type { DashboardBankClient } from "../infrastructure/http/dashboard/DashboardBankClient";
import type { DashboardBountyClient } from "../infrastructure/http/dashboard/DashboardBountyClient";
import type { DashboardBaseBackupsClient } from "../infrastructure/http/dashboard/DashboardBaseBackupsClient";
import type { DashboardBasesClient } from "../infrastructure/http/dashboard/DashboardBasesClient";
import type { DashboardMarketHistoryClient } from "../infrastructure/http/dashboard/DashboardMarketHistoryClient";
import type { DiscordAuditLogger } from "../modules/audit/DiscordAuditLogger";
import type { HoneypotService } from "../modules/moderation/honeypot/HoneypotService";
import type { LinkPreviewService } from "../modules/community/link-previews/LinkPreviewService";
import type { BotThreadRecords } from "../infrastructure/database/threads/BotThreadRecordRepository";
import type { DiscordAdapterClient } from "../infrastructure/http/discord-adapter/DiscordAdapterClient";
import type { ConvoyClient } from "../infrastructure/http/convoy/ConvoyClient";
import type { DuneApi } from "../infrastructure/http/dune-console/DuneApi";
import type { RuntimeMonitor } from "../modules/system/RuntimeMonitor";
import type { BotModuleSwitches } from "../modules/system/BotModuleSwitches";
import type { RateLimiter } from "../infrastructure/rate-limit/InMemoryRateLimiter";
import type { TicketRepository } from "../infrastructure/database/tickets/TicketRepository";
import type { DiscordGameChatBridge } from "../modules/chat/DiscordGameChatBridge";
import type { VoiceService } from "../modules/voice/VoiceService";
import type { MusicService } from "../modules/music/MusicService";
import type { DonationPanelConfig } from "../infrastructure/config/donations";
import type { ServerSettingsPanelConfig, TradeRatesPanelConfig } from "../infrastructure/config/communityPanels";
import type { LevelingService } from "../modules/community/leveling/LevelingService";
import type { StaffApplicationService } from "../modules/community/applications/StaffApplicationService";
import type { SuggestionService } from "../modules/community/suggestions/SuggestionService";
import type { MessageArchiveService } from "../modules/audit/MessageArchiveService";
import type { TicketAssistantService } from "../modules/tickets/assistant/TicketAssistantService";
import type { ChatbotService } from "../modules/community/chatbot/ChatbotService";
import type { ReminderService } from "../modules/community/reminders/ReminderService";
import type { GiveawayService } from "../modules/community/giveaways/GiveawayService";
import type { SelfRoleService } from "../modules/community/roles/SelfRoleService";
import type { StickyMessageService } from "../modules/community/sticky/StickyMessageService";
import type { ChatAvatars } from "../modules/chat/ChatAvatars";
import type { ChatChannelCleanup } from "../modules/chat/ChatChannelCleanup";
import type { GuideForumService } from "../modules/community/guides/GuideForumService";
import type { PatchNotesService } from "../modules/updates/patch-notes/PatchNotesService";
import type { DashboardReminderService } from "../modules/community/reminders/DashboardReminderService";
import type { DonationThanksService } from "../modules/community/donations/donationThanks";
import type { MemberLanguages } from "../modules/community/language/MemberLanguages";
import type { ModerationFeed } from "../modules/moderation/feed/ModerationFeed";
import type { PlayerReportService } from "../modules/tickets/reports/PlayerReportService";

import type { ReleaseTextTranslator } from "../modules/changelog/releaseTranslation";
import type { AiMessageTranslator } from "../modules/community/translation/aiMessageTranslator";

declare module "discord.js" {
  interface Client {
    dashboardChangelog?: DashboardChangelogClient;
    /** Translates release notes the dashboard has no translation for (the chatbot's AI model, when it is on). */
    releaseTranslator?: ReleaseTextTranslator;
    /** Translates members' messages for the "Translate" app command (the chatbot's AI model, when it is on). */
    messageTranslator?: AiMessageTranslator;
    dashboardRoadmap?: DashboardRoadmapClient;
    /** The dashboard's public Christmas advent calendar (needs DASHBOARD_URL). */
    dashboardAdvent?: DashboardAdventClient;
    /** Weekly Solaris and dungeon runs races from the dashboard (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardWeekly?: DashboardWeeklyClient;
    /** Past weekly race winners from the dashboard (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardHallOfFame?: DashboardHallOfFameClient;
    /** Atreides vs Harkonnen counts from the dashboard (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardFactions?: DashboardFactionsClient;
    /** Active Deep Desert spice fields from the dashboard (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardSpice?: DashboardSpiceClient;
    /** The server's live settings for the server info panel (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardServerConfig?: DashboardServerConfigClient;
    /** Join/Leave sign-ups for dashboard community events (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardEvents?: DashboardEventsClient;
    /** A member's own bases for `/base` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBases?: DashboardBasesClient;
    dashboardMarketHistory?: DashboardMarketHistoryClient;
    /** A member's own player bank for `/bank` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBank?: DashboardBankClient;
    /** The dashboard's bounty board for `/bounty` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBounties?: DashboardBountyClient;
    /** The dashboard's base backup import behind the Import Base panel. */
    dashboardBaseBackups?: DashboardBaseBackupsClient;
    panelStorage?: PanelStorage;
    releaseAnnouncements?: ReleaseAnnouncementStorage;
    /** Thread IDs the bot's features saved as theirs, so the duplicate thread cleanup keeps them. */
    threadRecords?: BotThreadRecords;
    honeypot?: HoneypotService;
    /** Previews for links to this server's threads and messages (LINK_PREVIEW_THREADS, LINK_PREVIEW_MESSAGES). */
    linkPreviews?: LinkPreviewService;
    music?: MusicService;
    leveling?: LevelingService;
    staffApplications?: StaffApplicationService;
    suggestions?: SuggestionService;
    chatbot?: ChatbotService;
    ticketAssistant?: TicketAssistantService;
    reminders?: ReminderService;
    giveaways?: GiveawayService;
    selfRoles?: SelfRoleService;
    /** Sticky notes staff keep at the bottom of channels with `/sticky` (needs DATABASE_URL). */
    stickyMessages?: StickyMessageService;
    /** Game guide forums (GUIDES_CHANNEL_ID and the other guide forum settings). */
    guideForums?: GuideForumService;
    /** Funcom's Dune: Awakening patch notes in the Dune updates channel (DUNE_UPDATES_CHANNEL_ID). */
    patchNotes?: PatchNotesService;
    dashboardReminders?: DashboardReminderService;
    /** Ko-fi thank-you posts from the dashboard's donations feed (DONATION_ANNOUNCE_CHANNEL_ID). */
    donationThanks?: DonationThanksService;
    /** Each member's last Discord language, for DMs the bot sends on its own. */
    memberLanguages?: MemberLanguages;
    /** Sends Discord moderation actions to the dashboard's member timelines (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    moderationFeed?: ModerationFeed;
    playerReports?: PlayerReportService;
    messageArchive?: MessageArchiveService;
    voiceRooms?: VoiceService;
    chatBridge?: DiscordGameChatBridge;
    chatAvatars?: ChatAvatars;
    chatCleanup?: ChatChannelCleanup;
    auditLogger: DiscordAuditLogger;
    auditLogInterval?: NodeJS.Timeout;
    presenceInterval?: NodeJS.Timeout;
    versionAnnouncementInterval?: NodeJS.Timeout;
    stormAnnouncementInterval?: NodeJS.Timeout;
    leaderboardPanelInterval?: NodeJS.Timeout;
    playerActivityInterval?: NodeJS.Timeout;
    statCountersInterval?: NodeJS.Timeout;
    stormCountdownInterval?: NodeJS.Timeout;
    rebootAlertInterval?: NodeJS.Timeout;
    spiceAlertInterval?: NodeJS.Timeout;
    healthAlertInterval?: NodeJS.Timeout;
    weeklyRecapInterval?: NodeJS.Timeout;
    serverInfoRefreshInterval?: NodeJS.Timeout;
    /** Re-reads the live stats on the bot control panel (shard 0, BOT_CONTROL_CHANNEL_ID). */
    botControlStatsInterval?: NodeJS.Timeout;
    /** Process health samples for the bot control panel and the dashboard heartbeat. */
    runtimeMonitor?: RuntimeMonitor;
    /** Modules staff paused on the dashboard's Discord bot page (needs DASHBOARD_URL and DASHBOARD_API_TOKEN to change). */
    moduleSwitches?: BotModuleSwitches;
    discordAdapter: DiscordAdapterClient | null;
    discordAdapterLinkPanelChannelId?: string;
    discordAdapterBlueprintPanelChannelId?: string;
    /** The Import Base panel (BASE_IMPORT_PANEL_CHANNEL_ID). */
    baseImportPanelChannelId?: string;
    discordRolePanelChannelId?: string;
    discordVerifyChannelId?: string;
    discordRulesChannelId?: string;
    discordServerInfoChannelId?: string;
    discordFaqPanelChannelId?: string;
    /** The "Support the server" donation panel (DONATION_PANEL_CHANNEL_ID). */
    donationPanel?: DonationPanelConfig;
    serverSettingsPanel?: ServerSettingsPanelConfig;
    tradeRatesPanel?: TradeRatesPanelConfig;
    tradeRatesInterval?: NodeJS.Timeout;
    discordAnnouncementChannelId?: string;
    discordTicketPanelChannelId?: string;
    discordBotControlChannelId?: string;
    discordTicketCategoryId?: string;
    discordTicketTranscriptChannelId?: string;
    duneApi: DuneApi;
    convoyApi: ConvoyClient | null;
    versionAnnouncementIntervalMinutes?: number;
    interactionRateLimiter: RateLimiter;
    tickets: TicketRepository | null;
    allowedGuildIds: readonly string[];
  }
}
