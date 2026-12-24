import type { TicketDeskService } from "../modules/tickets/desk/TicketDeskService.js";
import type { TradePriceStorage } from "../infrastructure/database/market/TradePriceRepository.js";
import type { PanelStorage } from "../infrastructure/database/panels/PanelRepository.js";
import type { ReleaseAnnouncementStorage } from "../infrastructure/database/releases/ReleaseAnnouncementRepository.js";
import type { DashboardChangelogClient } from "../infrastructure/http/dashboard/DashboardChangelogClient.js";
import type { DashboardAdventClient } from "../infrastructure/http/dashboard/DashboardAdventClient.js";
import type { DashboardRoadmapClient } from "../infrastructure/http/dashboard/DashboardRoadmapClient.js";
import type { DashboardWeeklyClient } from "../infrastructure/http/dashboard/DashboardWeeklyClient.js";
import type { DashboardHallOfFameClient } from "../infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import type { DashboardFactionsClient } from "../infrastructure/http/dashboard/DashboardFactionsClient.js";
import type { DashboardSpiceClient } from "../infrastructure/http/dashboard/DashboardSpiceClient.js";
import type { DashboardPopulationClient } from "../infrastructure/http/dashboard/DashboardPopulationClient.js";
import type { DashboardServerConfigClient } from "../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import type { DashboardRulesClient } from "../infrastructure/http/dashboard/DashboardRulesClient.js";
import type { DashboardEventsClient } from "../infrastructure/http/dashboard/DashboardEventsClient.js";
import type { DashboardBankClient } from "../infrastructure/http/dashboard/DashboardBankClient.js";
import type { DashboardGuildOverviewClient } from "../infrastructure/http/dashboard/DashboardGuildOverviewClient.js";
import type { DashboardMarketWatchClient } from "../infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import type { DashboardStreaksClient } from "../infrastructure/http/dashboard/DashboardStreaksClient.js";
import type { DashboardSeasonClient } from "../infrastructure/http/dashboard/DashboardSeasonClient.js";
import type { DashboardTradeClient } from "../infrastructure/http/dashboard/DashboardTradeClient.js";
import type { DashboardBountyClient } from "../infrastructure/http/dashboard/DashboardBountyClient.js";
import type { DashboardBaseBackupsClient } from "../infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import type { DashboardBasesClient } from "../infrastructure/http/dashboard/DashboardBasesClient.js";
import type { DashboardWhereamiClient } from "../infrastructure/http/dashboard/DashboardWhereamiClient.js";
import type { DashboardLanguageClient } from "../infrastructure/http/dashboard/DashboardLanguageClient.js";
import type { DashboardDmSettingsClient } from "../infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import type { DashboardMarketHistoryClient } from "../infrastructure/http/dashboard/DashboardMarketHistoryClient.js";
import type { DiscordAuditLogger } from "../modules/audit/DiscordAuditLogger.js";
import type { HoneypotService } from "../modules/moderation/honeypot/HoneypotService.js";
import type { LinkPreviewService } from "../modules/community/link-previews/LinkPreviewService.js";
import type { PresenceAlertService } from "../modules/administration/presence-alerts/PresenceAlertService.js";
import type { BotThreadRecords } from "../infrastructure/database/threads/BotThreadRecordRepository.js";
import type { DiscordAdapterClient } from "../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import type { ConvoyClient } from "../infrastructure/http/convoy/ConvoyClient.js";
import type { DuneApi } from "../infrastructure/http/dune-console/DuneApi.js";
import type { RuntimeMonitor } from "../modules/system/RuntimeMonitor.js";
import type { BotModuleSwitches } from "../modules/system/BotModuleSwitches.js";
import type { RateLimiter } from "../infrastructure/rate-limit/InMemoryRateLimiter.js";
import type { TicketRepository } from "../infrastructure/database/tickets/TicketRepository.js";
import type { DiscordGameChatBridge } from "../modules/chat/DiscordGameChatBridge.js";
import type { ChatRelaySettings } from "../modules/chat/relay-settings/ChatRelaySettings.js";
import type { GameBroadcastStorage } from "../infrastructure/database/chat/GameBroadcastRepository.js";
import type { DataCleanupStorage } from "../infrastructure/database/maintenance/DataCleanupRepository.js";
import type { CrashReporter } from "../modules/system/crash-reports/crashReports.js";
import type { VoiceService } from "../modules/voice/VoiceService.js";
import type { MusicService } from "../modules/music/MusicService.js";
import type { DonationPanelConfig } from "../infrastructure/config/donations.js";
import type { ServerSettingsPanelConfig, TradeRatesPanelConfig } from "../infrastructure/config/communityPanels.js";
import type { LevelingService } from "../modules/community/leveling/LevelingService.js";
import type { StaffApplicationService } from "../modules/community/applications/StaffApplicationService.js";
import type { SuggestionService } from "../modules/community/suggestions/SuggestionService.js";
import type { MessageArchiveService } from "../modules/audit/MessageArchiveService.js";
import type { TicketAssistantService } from "../modules/tickets/assistant/TicketAssistantService.js";
import type { TicketWaitService } from "../modules/tickets/waits/TicketWaitService.js";
import type { TicketTranscriptUploader } from "../modules/tickets/transcriptUpload.js";
import type { GuildChatChannelService } from "../modules/chat/guild-channels/GuildChatChannelService.js";
import type { TicketRoutingConfig } from "../infrastructure/config/ticketRouting.js";
import type { ChatbotService } from "../modules/community/chatbot/ChatbotService.js";
import type { ReminderService } from "../modules/community/reminders/ReminderService.js";
import type { CannedAnswerStorage } from "../infrastructure/database/answers/CannedAnswerRepository.js";
import type { TempRoleStorage } from "../infrastructure/database/temp-roles/TempRoleRepository.js";
import type { ModerationCaseStorage } from "../infrastructure/database/moderation/ModerationCaseRepository.js";
import type { WarningService } from "../modules/moderation/warnings/WarningService.js";
import type { BanAppealService } from "../modules/moderation/appeals/BanAppealService.js";
import type { FactionRoleService } from "../modules/community/faction-roles/FactionRoleService.js";
import type { GuildRoleService } from "../modules/community/guild-roles/GuildRoleService.js";
import type { LfgService } from "../modules/community/lfg/LfgService.js";
import type { LfgTemplateService } from "../modules/community/lfg/LfgTemplateService.js";
import type { MusicPlaylistStorage } from "../infrastructure/database/music/MusicPlaylistRepository.js";
import type { DashboardJobsClient } from "../infrastructure/http/dashboard/DashboardJobsClient.js";
import type { GiftStorage } from "../infrastructure/database/gifts/GiftExchangeRepository.js";
import type { FriendStorage } from "../infrastructure/database/friends/FriendRepository.js";
import type { CrowdAlertStorage } from "../infrastructure/database/players/CrowdAlertRepository.js";
import type { StormReminderStorage } from "../infrastructure/database/storms/StormReminderRepository.js";
import type { RaidModeService } from "../modules/moderation/raid/RaidModeService.js";
import type { SlowmodeScheduleService } from "../modules/moderation/slowmode-schedule/SlowmodeScheduleService.js";
import type { EventVoiceChannelService } from "../modules/community/events/EventVoiceChannelService.js";
import type { MonthlyLeaderboardRepository } from "../infrastructure/database/leaderboards/MonthlyLeaderboardRepository.js";
import type { NewAccountReviewService } from "../modules/moderation/newAccounts/NewAccountReviewService.js";
import type { CommandCounters } from "../modules/system/CommandCounters.js";
import type { CommandReplyTimes } from "../modules/system/CommandReplyTimes.js";
import type { CommandUsageRecorder } from "../modules/system/CommandUsage.js";
import type { WelcomeDmService } from "../modules/community/welcome/WelcomeDmService.js";
import type { GiveawayService } from "../modules/community/giveaways/GiveawayService.js";
import type { PollService } from "../modules/community/polls/PollService.js";
import type { SelfRoleService } from "../modules/community/roles/SelfRoleService.js";
import type { StickyMessageService } from "../modules/community/sticky/StickyMessageService.js";
import type { ChatAvatars } from "../modules/chat/ChatAvatars.js";
import type { ChatChannelCleanup } from "../modules/chat/ChatChannelCleanup.js";
import type { GuideForumService } from "../modules/community/guides/GuideForumService.js";
import type { PatchNotesService } from "../modules/updates/patch-notes/PatchNotesService.js";
import type { DashboardReminderService } from "../modules/community/reminders/DashboardReminderService.js";
import type { DonationThanksService } from "../modules/community/donations/donationThanks.js";
import type { MarketReportPostService } from "../modules/market/marketReportPosts.js";
import type { GuildWarsReportPostService } from "../modules/world/guildWarsReportPosts.js";
import type { BountyClaimPostService } from "../modules/players/bounty/bountyClaimPosts.js";
import type { IceBuybackService } from "../modules/market/iceBuyback.js";
import type { BountyBoardPanelService } from "../modules/players/bounty/bountyBoardPanel.js";
import type { SupporterRoleService } from "../modules/community/donations/supporterRole.js";
import type { MemberLanguages } from "../modules/community/language/MemberLanguages.js";
import type { PlayerLinkRecordStorage } from "../infrastructure/database/members/PlayerLinkRecordRepository.js";
import type { DmFallbackService } from "../modules/community/dm-fallback/dmFallback.js";
import type { DailyTipService } from "../modules/community/daily-tip/DailyTipService.js";
import type { EventCheckInService } from "../modules/community/events/EventCheckInService.js";
import type { EventResultsService } from "../modules/community/events/EventResultsService.js";
import type { AllowedLinksService } from "../modules/moderation/allowed-links/AllowedLinksService.js";
import type { MessageLogSearch } from "../infrastructure/database/messages/MessageLogRepository.js";
import type { PlayerLinkHistoryStorage } from "../infrastructure/database/members/PlayerLinkHistoryRepository.js";
import type { ModerationFeed } from "../modules/moderation/feed/ModerationFeed.js";
import type { PlayerReportService } from "../modules/tickets/reports/PlayerReportService.js";

import type { ReleaseTextTranslator } from "../modules/changelog/releaseTranslation.js";
import type { AiMessageTranslator } from "../modules/community/translation/aiMessageTranslator.js";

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
    /** Players-online history for the `/server status` chart (#90). */
    dashboardPopulation?: DashboardPopulationClient;
    /** The server's live settings for the server info panel (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardServerConfig?: DashboardServerConfigClient;
    /** The dashboard's community rule book for the rules post (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardRules?: DashboardRulesClient;
    /** Join/Leave sign-ups for dashboard community events (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardEvents?: DashboardEventsClient;
    /** A member's own bases for `/base` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBases?: DashboardBasesClient;
    dashboardWhereami?: DashboardWhereamiClient;
    dashboardLanguage?: DashboardLanguageClient;
    /** A member's Discord DM settings for `/notify`, shared with the dashboard (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardDmSettings?: DashboardDmSettingsClient;
    dashboardMarketHistory?: DashboardMarketHistoryClient;
    /** A member's own player bank for `/bank` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBank?: DashboardBankClient;
    /** `/trade` (#68): player trades on the dashboard bank. */
    dashboardTrades?: DashboardTradeClient;
    /** `/daily` (#72): the dashboard login streak and its rewards. */
    dashboardStreaks?: DashboardStreaksClient;
    dashboardSeason?: DashboardSeasonClient;
    /** `/guild` (#69): the member's guild at a glance. */
    dashboardGuildOverview?: DashboardGuildOverviewClient;
    /** `/market-watch` (#74): the member's market planner watchlist and price alerts. */
    dashboardMarketWatch?: DashboardMarketWatchClient;
    /** The dashboard's bounty board for `/bounty` (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    dashboardBounties?: DashboardBountyClient;
    /** The dashboard's base backup import behind the Import Base panel. */
    dashboardBaseBackups?: DashboardBaseBackupsClient;
    panelStorage?: PanelStorage;
    /** Yesterday's lowest asks for the trade rates panel's price arrows. */
    tradePrices?: TradePriceStorage;
    releaseAnnouncements?: ReleaseAnnouncementStorage;
    /** Thread IDs the bot's features saved as theirs, so the duplicate thread cleanup keeps them. */
    threadRecords?: BotThreadRecords;
    honeypot?: HoneypotService;
    /** Previews for links to this server's threads and messages (LINK_PREVIEW_THREADS, LINK_PREVIEW_MESSAGES). */
    linkPreviews?: LinkPreviewService;
    /** DMs when a watched Discord account goes offline (PRESENCE_ALERT_USER_IDS). */
    presenceAlerts?: PresenceAlertService;
    music?: MusicService;
    /** Saved music playlists (#75); set when music is. */
    /** Friend online alerts (#67); needs PostgreSQL. */
    friends?: FriendStorage;
    gifts?: GiftStorage;
    dashboardAwards?: import("../infrastructure/http/dashboard/DashboardAwardsClient.js").DashboardAwardsClient;
    dashboardGameAchievements?: import("../infrastructure/http/dashboard/DashboardGameAchievementsClient.js").DashboardGameAchievementsClient;
    dashboardUnwrapped?: import("../infrastructure/http/dashboard/DashboardUnwrappedClient.js").DashboardUnwrappedClient;
    dashboardClubs?: import("../infrastructure/http/dashboard/DashboardClubsClient.js").DashboardClubsClient;
    dashboardJobs?: DashboardJobsClient;
    /** Server busy and quiet alerts (#137; needs DATABASE_URL). */
    crowdAlerts?: CrowdAlertStorage;
    friendAlertInterval?: NodeJS.Timeout;
    cannedAnswers?: CannedAnswerStorage;
    tempRoles?: TempRoleStorage;
    tempRoleInterval?: NodeJS.Timeout;
    /** Server busy and quiet alerts poller (#137, shard 0). */
    crowdAlertInterval?: NodeJS.Timeout;
    /** Daily cleanup of old data (#144), primary shard only. */
    dataCleanupInterval?: NodeJS.Timeout;
    dataCleanup?: DataCleanupStorage;
    /** Staff crash reports (#143); undefined while CRASH_REPORT_CHANNEL_ID is empty. */
    crashReports?: CrashReporter;
    /** Personal storm reminder DMs (#58); present when PostgreSQL is configured. */
    stormReminders?: StormReminderStorage;
    stormReminderInterval?: NodeJS.Timeout;
    musicPlaylists?: MusicPlaylistStorage;
    leveling?: LevelingService;
    staffApplications?: StaffApplicationService;
    suggestions?: SuggestionService;
    chatbot?: ChatbotService;
    ticketAssistant?: TicketAssistantService;
    /** Ticket category staff roles and the wait alert setting (#77); always loaded. */
    ticketRouting?: TicketRoutingConfig;
    /** Ticket answer timers and wait alerts (#77); set when tickets have PostgreSQL. */
    ticketWaits?: TicketWaitService;
    /** Puts closed ticket transcripts on the dashboard (#78); set with DASHBOARD_URL and DASHBOARD_API_TOKEN. */
    ticketTranscripts?: TicketTranscriptUploader;
    /** Lets staff work tickets from the dashboard; off with TICKET_DESK=false. */
    ticketDesk?: TicketDeskService;
    reminders?: ReminderService;
    giveaways?: GiveawayService;
    polls?: PollService;
    /** Looking-for-group posts from `/lfg` (needs DATABASE_URL). */
    lfg?: LfgService;
    /** `/lfg` templates (#103; needs DATABASE_URL). */
    lfgTemplates?: LfgTemplateService;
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
    /** Public "bounty claimed" posts from the dashboard's bounty feed (BOUNTY_CLAIMS_CHANNEL_ID, #73). */
    bountyClaimPosts?: BountyClaimPostService;
    /** The live bounty board message (BOUNTY_BOARD_CHANNEL_ID). */
    bountyBoard?: BountyBoardPanelService;
    /** Processed Ice buyback on the in-game exchange. */
    iceBuyback?: IceBuybackService;
    marketReportPosts?: MarketReportPostService;
    guildWarsReportPosts?: GuildWarsReportPostService;
    gameNews?: import("../modules/community/news/gameNews.js").GameNewsService;
    hallOfFamePosts?: import("../modules/players/leaderboard/hallOfFamePosts.js").HallOfFamePostService;
    supporterRole?: SupporterRoleService;
    twitchAnnouncer?: import("../modules/community/streams/twitchAnnouncer.js").TwitchAnnouncerService;
    linkReminder?: import("../modules/players/linking/linkReminder.js").LinkReminderService;
    pvpKillFeed?: import("../modules/players/activity/pvpKillFeed.js").PvpKillFeedService;
    newYearCountdown?: import("../modules/community/events/newYearCountdown.js").NewYearCountdownService;
    autoModSummary?: import("../modules/moderation/automod/automodSummary.js").AutoModSummaryService;
    /** Each member's last Discord language, for DMs the bot sends on its own. */
    memberLanguages?: MemberLanguages;
    /** When members linked through the bot and when staff last saw the link confirmed (#112; needs DATABASE_URL). */
    playerLinkRecords?: PlayerLinkRecordStorage;
    /** Channel notices when a DM can't reach a member (#116; needs DATABASE_URL and DM_FALLBACK_CHANNEL_ID). */
    dmFallback?: DmFallbackService;
    /** One game tip a day from the written guides (#110; needs DATABASE_URL and DAILY_TIP_CHANNEL_ID). */
    dailyTips?: DailyTipService;
    /** Check in buttons for dashboard events (#105; needs EVENT_CHECK_IN_CHANNEL_ID, DATABASE_URL and the dashboard). */
    eventCheckIns?: EventCheckInService;
    /** Results posts for finished dashboard events (#135; needs DATABASE_URL and the dashboard; EVENT_RESULTS_CHANNEL_ID). */
    eventResults?: EventResultsService;
    /** Allowed links per channel (#108; needs DATABASE_URL). */
    allowedLinks?: AllowedLinksService;
    /** Roles whose members may post any link in a channel with a rule (`ALLOWED_LINKS_EXEMPT_ROLE_IDS`). */
    allowedLinksExemptRoles?: string[];
    /** Staff search over the message archive for deleted and edited messages (#106; needs DATABASE_URL). */
    messageLog?: MessageLogSearch;
    /** Linked, switched and unlinked characters per member, for staff in /userinfo (#65; needs DATABASE_URL). */
    playerLinkHistory?: PlayerLinkHistoryStorage;
    /** Sends Discord moderation actions to the dashboard's member timelines (needs DASHBOARD_URL and DASHBOARD_API_TOKEN). */
    moderationFeed?: ModerationFeed;
    /** Warning points from `/moderation warn` (needs DATABASE_URL). */
    warnings?: WarningService;
    /** Case numbers for moderation actions (needs DATABASE_URL). */
    moderationCases?: ModerationCaseStorage;
    /** Ban appeals (#54, BAN_APPEAL_CHANNEL_ID); needs DATABASE_URL. */
    banAppeals?: BanAppealService;
    /** Raid mode from `/moderation raid` (needs DATABASE_URL). */
    raidMode?: RaidModeService;
    /** Scheduled slow mode per channel (#107; needs DATABASE_URL). */
    slowmodeSchedules?: SlowmodeScheduleService;
    /** Voice channels for community events (#52, EVENT_VOICE_CHANNELS; needs DATABASE_URL). */
    eventVoiceChannels?: EventVoiceChannelService;
    /** Month-start leaderboard snapshots for the monthly recap (#59; needs DATABASE_URL). */
    monthlyLeaderboards?: MonthlyLeaderboardRepository;
    /** New account review (#80): set when NEW_ACCOUNT_MIN_AGE_DAYS is on and DATABASE_URL is set. */
    newAccountReview?: NewAccountReviewService;
    /** Discord roles for in-game guilds (#70, `GUILD_ROLES`; needs DATABASE_URL and the Discord Adapter). */
    /** Private Discord channels for in-game guild chat (#81, GUILD_CHAT_CHANNELS). */
    guildChatChannels?: GuildChatChannelService;
    guildRoles?: GuildRoleService;
    /** Guild roster posts (`GUILD_ROSTER_CHANNEL_ID`); started once Discord is ready. */
    guildRosterPosts?: import("../modules/community/guild-roster/GuildRosterPosts.js").GuildRosterPosts;
    /** Faction roles (#71): Atreides or Harkonnen from faction reputation. */
    factionRoles?: FactionRoleService;
    /** Welcome DMs with quick-start buttons (#101, needs DATABASE_URL; `WELCOME_DM=off` turns them off). */
    welcomeDms?: WelcomeDmService;
    playerReports?: PlayerReportService;
    messageArchive?: MessageArchiveService;
    voiceRooms?: VoiceService;
    chatBridge?: DiscordGameChatBridge;
    /** Which game chats each bridge channel carries (#114; needs DATABASE_URL). */
    chatRelaySettings?: ChatRelaySettings;
    /** Staff broadcast log (#139); set when the chat bridge and PostgreSQL are both on. */
    gameBroadcasts?: GameBroadcastStorage;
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
    mapStatusLogInterval?: NodeJS.Timeout;
    stormCountdownInterval?: NodeJS.Timeout;
    rebootAlertInterval?: NodeJS.Timeout;
    spiceAlertInterval?: NodeJS.Timeout;
    healthAlertInterval?: NodeJS.Timeout;
    weeklyRecapInterval?: NodeJS.Timeout;
    monthlyRecapInterval?: NodeJS.Timeout;
    serverInfoRefreshInterval?: NodeJS.Timeout;
    rulesRefreshInterval?: NodeJS.Timeout;
    /** Re-reads the live stats on the bot control panel (shard 0, BOT_CONTROL_CHANNEL_ID). */
    botControlStatsInterval?: NodeJS.Timeout;
    /** Process health samples for the bot control panel and the dashboard heartbeat. */
    runtimeMonitor?: RuntimeMonitor;
    /** Commands run and command errors since start, for the dashboard check-in (#95). */
    commandCounters?: CommandCounters;
    /** How long commands took in the last hour, for the dashboard check-in and its Discord bot page (#146). */
    commandReplyTimes?: CommandReplyTimes;
    /** Command uses per day (#142), stored in PostgreSQL; unset without a database. */
    commandUsage?: CommandUsageRecorder;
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
    discordWelcomePanelChannelId?: string;
    /** The "Support the server" donation panel (DONATION_PANEL_CHANNEL_ID). */
    donationPanel?: DonationPanelConfig;
    serverSettingsPanel?: ServerSettingsPanelConfig;
    tradeRatesPanel?: TradeRatesPanelConfig;
    tradeRatesInterval?: NodeJS.Timeout;
    /** The one duplicate thread check after a start. */
    duplicateThreadCheckTimer?: NodeJS.Timeout;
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
