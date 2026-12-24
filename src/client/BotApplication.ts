import { PanelRepository } from "../infrastructure/database/panels/PanelRepository.js";
import { InMemoryTradePriceStorage, TradePriceRepository } from "../infrastructure/database/market/TradePriceRepository.js";
import { ReleaseAnnouncementRepository } from "../infrastructure/database/releases/ReleaseAnnouncementRepository.js";
import { DashboardChangelogClient } from "../infrastructure/http/dashboard/DashboardChangelogClient.js";
import { DashboardRoadmapClient } from "../infrastructure/http/dashboard/DashboardRoadmapClient.js";
import { DashboardAdventClient } from "../infrastructure/http/dashboard/DashboardAdventClient.js";
import { DashboardWeeklyClient } from "../infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { DashboardHallOfFameClient } from "../infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import { DashboardFactionsClient } from "../infrastructure/http/dashboard/DashboardFactionsClient.js";
import { DashboardSpiceClient } from "../infrastructure/http/dashboard/DashboardSpiceClient.js";
import { DashboardPopulationClient } from "../infrastructure/http/dashboard/DashboardPopulationClient.js";
import { DashboardServerConfigClient } from "../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { DashboardRulesClient } from "../infrastructure/http/dashboard/DashboardRulesClient.js";
import { DashboardAchievementsClient } from "../infrastructure/http/dashboard/DashboardAchievementsClient.js";
import { DashboardEventsClient } from "../infrastructure/http/dashboard/DashboardEventsClient.js";
import { DashboardBankClient } from "../infrastructure/http/dashboard/DashboardBankClient.js";
import { DashboardGuildOverviewClient } from "../infrastructure/http/dashboard/DashboardGuildOverviewClient.js";
import { DashboardMarketWatchClient } from "../infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import { DashboardStreaksClient } from "../infrastructure/http/dashboard/DashboardStreaksClient.js";
import { DashboardSeasonClient } from "../infrastructure/http/dashboard/DashboardSeasonClient.js";
import { DashboardTradeClient } from "../infrastructure/http/dashboard/DashboardTradeClient.js";
import { DashboardBountyClient } from "../infrastructure/http/dashboard/DashboardBountyClient.js";
import { DashboardBaseBackupsClient } from "../infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import { DashboardJobsClient } from "../infrastructure/http/dashboard/DashboardJobsClient.js";
import { DashboardBasesClient } from "../infrastructure/http/dashboard/DashboardBasesClient.js";
import { DashboardWhereamiClient } from "../infrastructure/http/dashboard/DashboardWhereamiClient.js";
import { DashboardLanguageClient } from "../infrastructure/http/dashboard/DashboardLanguageClient.js";
import { DashboardDmSettingsClient } from "../infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { DashboardMarketHistoryClient } from "../infrastructure/http/dashboard/DashboardMarketHistoryClient.js";
import { DashboardHeartbeatClient } from "../infrastructure/http/dashboard/DashboardHeartbeatClient.js";
import { DashboardStatsClient } from "../infrastructure/http/dashboard/DashboardStatsClient.js";
import { DashboardStaffRolesClient } from "../infrastructure/http/dashboard/DashboardStaffRolesClient.js";
import { BotStatsRepository } from "../infrastructure/database/stats/BotStatsRepository.js";
import { CommandUsageRepository } from "../infrastructure/database/stats/CommandUsageRepository.js";
import { cleanupResources } from "../shared/process/cleanupResources.js";
import { GatewayIntentBits, Options, Partials } from "discord.js";
import { DuneApi } from "../infrastructure/http/dune-console/DuneApi.js";
import { DiscordAdapterClient } from "../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { ConvoyClient } from "../infrastructure/http/convoy/ConvoyClient.js";
import type { LogChannels } from "../modules/audit/logChannels.js";
import { DiscordAuditLogger } from "../modules/audit/DiscordAuditLogger.js";
import { createLogger, createSapphireLogger } from "./logger.js";
import { getBotVersion } from "../infrastructure/config/version.js";
import { InMemoryRateLimitStore, RateLimiter } from "../infrastructure/rate-limit/InMemoryRateLimiter.js";
import { TicketRepository, type DatabasePoolOptions } from "../infrastructure/database/tickets/TicketRepository.js";
import { ArrakisClient } from "./ArrakisClient.js";
import type { ChatBridgeConfig } from "../infrastructure/config/chatBridge.js";
import { DiscordGameChatBridge } from "../modules/chat/DiscordGameChatBridge.js";
import { ChatRelaySettings } from "../modules/chat/relay-settings/ChatRelaySettings.js";
import { ChatRelaySettingsRepository } from "../infrastructure/database/chat/ChatRelaySettingsRepository.js";
import { GameBroadcastRepository } from "../infrastructure/database/chat/GameBroadcastRepository.js";
import { DataCleanupRepository } from "../infrastructure/database/maintenance/DataCleanupRepository.js";
import { loadDataCleanupConfig } from "../infrastructure/config/dataCleanup.js";
import { loadCrashReportConfig } from "../infrastructure/config/crashReports.js";
import { createCrashReporter } from "../modules/system/crash-reports/crashReports.js";
import { GameChatAssistant } from "../modules/chat/GameChatAssistant.js";
import { listGameGuildIds } from "../modules/chat/gameGuildIds.js";
import type { GameChatAiConfig } from "../infrastructure/config/gameChatAi.js";
import type { GuidesConfig } from "../infrastructure/config/guides.js";
import { GuidePostRepository } from "../infrastructure/database/guides/GuidePostRepository.js";
import { GuideForumService } from "../modules/community/guides/GuideForumService.js";
import { GuideScout } from "../modules/community/guides/GuideScout.js";
import type { PatchNotesConfig } from "../infrastructure/config/patchNotes.js";
import type { DonationPanelConfig, DonationThanksConfig, SupporterRoleConfig } from "../infrastructure/config/donations.js";
import type { BountyClaimsConfig } from "../infrastructure/config/bountyClaims.js";
import type { ServerSettingsPanelConfig, TradeRatesPanelConfig } from "../infrastructure/config/communityPanels.js";
import { DonationThanksService } from "../modules/community/donations/donationThanks.js";
import { MarketReportPostService } from "../modules/market/marketReportPosts.js";
import { GuildWarsReportPostService } from "../modules/world/guildWarsReportPosts.js";
import { DashboardGuildWarsReportClient } from "../infrastructure/http/dashboard/DashboardGuildWarsReportClient.js";
import type { GuildWarsReportConfig } from "../infrastructure/config/guildWarsReport.js";
import { NewYearCountdownService } from "../modules/community/events/newYearCountdown.js";
import { LinkReminderService } from "../modules/players/linking/linkReminder.js";
import { loadTwitchConfig } from "../infrastructure/config/twitch.js";
import { TwitchClient } from "../infrastructure/http/twitch/TwitchClient.js";
import { TwitchAnnouncerService } from "../modules/community/streams/twitchAnnouncer.js";
import { PvpKillFeedService } from "../modules/players/activity/pvpKillFeed.js";
import { AutoModSummaryService } from "../modules/moderation/automod/automodSummary.js";
import { GameNewsService } from "../modules/community/news/gameNews.js";
import { HallOfFamePostService } from "../modules/players/leaderboard/hallOfFamePosts.js";
import { DashboardMarketReportClient } from "../infrastructure/http/dashboard/DashboardMarketReportClient.js";
import type { MarketReportConfig } from "../infrastructure/config/marketReport.js";
import { BountyClaimPostService } from "../modules/players/bounty/bountyClaimPosts.js";
import { BountyBoardPanelService } from "../modules/players/bounty/bountyBoardPanel.js";
import type { BountyBoardConfig } from "../infrastructure/config/bountyBoard.js";
import type { IceBuybackConfig } from "../infrastructure/config/iceBuyback.js";
import { IceBuybackRepository } from "../infrastructure/database/game/IceBuybackRepository.js";
import { IceBuybackService } from "../modules/market/iceBuyback.js";
import { DashboardBountyClaimsClient } from "../infrastructure/http/dashboard/DashboardBountyClaimsClient.js";
import { SupporterRoleService } from "../modules/community/donations/supporterRole.js";
import { SupporterRoleOptOutRepository } from "../infrastructure/database/donations/SupporterRoleOptOutRepository.js";
import { DashboardDonationsClient } from "../infrastructure/http/dashboard/DashboardDonationsClient.js";
import { PatchNotesRepository } from "../infrastructure/database/patch-notes/PatchNotesRepository.js";
import { FuncomPatchNotesClient } from "../infrastructure/http/funcom/FuncomPatchNotesClient.js";
import { PatchNotesService } from "../modules/updates/patch-notes/PatchNotesService.js";
import { ChatPlayerNames } from "../modules/chat/ChatPlayerNames.js";
import { VoiceRepository } from "../infrastructure/database/voice/VoiceRepository.js";
import { VoiceService } from "../modules/voice/VoiceService.js";
import type { VoiceSetupConfig } from "../infrastructure/config/voiceRooms.js";
import type { MusicConfig } from "../infrastructure/config/music.js";
import { MusicService } from "../modules/music/MusicService.js";
import { MusicRepository } from "../infrastructure/database/music/MusicRepository.js";
import { MusicPlaylistRepository } from "../infrastructure/database/music/MusicPlaylistRepository.js";
import { PLAYLIST_RULES } from "../modules/music/musicPlaylists.js";
import { GiftExchangeRepository } from "../infrastructure/database/gifts/GiftExchangeRepository.js";
import { FriendRepository } from "../infrastructure/database/friends/FriendRepository.js";
import { CrowdAlertRepository } from "../infrastructure/database/players/CrowdAlertRepository.js";
import { StormReminderRepository } from "../infrastructure/database/storms/StormReminderRepository.js";
import { MusicMuteRepository } from "../infrastructure/database/music/MusicMuteRepository.js";
import { MusicVoiceMute } from "../modules/music/MusicVoiceMute.js";
import { LevelRepository } from "../infrastructure/database/leveling/LevelRepository.js";
import { LevelingService } from "../modules/community/leveling/LevelingService.js";
import { CommunityXpService } from "../modules/community/leveling/CommunityXpService.js";
import { LEVEL_ROLE_TIERS } from "../modules/community/leveling/levelRoles.js";
import { CommunityXpRepository } from "../infrastructure/database/leveling/CommunityXpRepository.js";
import { DashboardCommunityXpClient } from "../infrastructure/http/dashboard/DashboardCommunityXpClient.js";
import type { LevelRoleConfig } from "../infrastructure/config/leveling.js";
import type { StaffApplicationConfig } from "../infrastructure/config/staffApplications.js";
import { StaffApplicationRepository } from "../infrastructure/database/applications/StaffApplicationRepository.js";
import { StaffApplicationService } from "../modules/community/applications/StaffApplicationService.js";
import { MessageArchiveRepository } from "../infrastructure/database/messages/MessageArchiveRepository.js";
import { MessageArchiveService } from "../modules/audit/MessageArchiveService.js";
import { HoneypotService } from "../modules/moderation/honeypot/HoneypotService.js";
import { stopHoneypotRename } from "../modules/moderation/honeypot/honeypotRename.js";
import { HoneypotRepository } from "../infrastructure/database/honeypot/HoneypotRepository.js";
import { ReminderRepository } from "../infrastructure/database/reminders/ReminderRepository.js";
import { ReminderService } from "../modules/community/reminders/ReminderService.js";
import { CannedAnswerRepository } from "../infrastructure/database/answers/CannedAnswerRepository.js";
import { TempRoleRepository } from "../infrastructure/database/temp-roles/TempRoleRepository.js";
import { GiveawayRepository } from "../infrastructure/database/giveaways/GiveawayRepository.js";
import { GiveawayService } from "../modules/community/giveaways/GiveawayService.js";
import { PollRepository } from "../infrastructure/database/polls/PollRepository.js";
import { PollService } from "../modules/community/polls/PollService.js";
import { DashboardPollsClient } from "../infrastructure/http/dashboard/DashboardPollsClient.js";
import { SelfRoleRepository } from "../infrastructure/database/roles/SelfRoleRepository.js";
import { SelfRoleService } from "../modules/community/roles/SelfRoleService.js";
import { StickyMessageService, discordStickyGateway } from "../modules/community/sticky/StickyMessageService.js";
import { StickyMessageRepository } from "../infrastructure/database/sticky/StickyMessageRepository.js";
import { loadFactionRolesConfig } from "../infrastructure/config/factionRoles.js";
import { loadGuildRolesConfig } from "../infrastructure/config/guildRoles.js";
import { loadGuildChatChannelsConfig } from "../infrastructure/config/guildChatChannels.js";
import { GuildChatChannelRepository } from "../infrastructure/database/chat/GuildChatChannelRepository.js";
import { GuildChatChannelService } from "../modules/chat/guild-channels/GuildChatChannelService.js";
import { FactionRoleRepository } from "../infrastructure/database/roles/FactionRoleRepository.js";
import { GuildRoleRepository } from "../infrastructure/database/roles/GuildRoleRepository.js";
import { FactionRoleService } from "../modules/community/faction-roles/FactionRoleService.js";
import { discordRosterChannel, GuildRosterPosts } from "../modules/community/guild-roster/GuildRosterPosts.js";
import { GuildRoleService } from "../modules/community/guild-roles/GuildRoleService.js";
import { LfgRepository } from "../infrastructure/database/lfg/LfgRepository.js";
import { LfgTemplateRepository } from "../infrastructure/database/lfg/LfgTemplateRepository.js";
import { LfgService } from "../modules/community/lfg/LfgService.js";
import { LfgTemplateService } from "../modules/community/lfg/LfgTemplateService.js";
import { ModerationCaseRepository } from "../infrastructure/database/moderation/ModerationCaseRepository.js";
import { WarningRepository } from "../infrastructure/database/moderation/WarningRepository.js";
import { loadWarningConfig } from "../infrastructure/config/warnings.js";
import { WarningService } from "../modules/moderation/warnings/WarningService.js";
import { RaidModeRepository } from "../infrastructure/database/moderation/RaidModeRepository.js";
import { RaidModeService } from "../modules/moderation/raid/RaidModeService.js";
import { SlowmodeScheduleService, discordSlowmodeDeps } from "../modules/moderation/slowmode-schedule/SlowmodeScheduleService.js";
import { loadEventVoiceChannelsConfig } from "../infrastructure/config/eventVoiceChannels.js";
import { EventVoiceChannelRepository } from "../infrastructure/database/events/EventVoiceChannelRepository.js";
import { MonthlyLeaderboardRepository } from "../infrastructure/database/leaderboards/MonthlyLeaderboardRepository.js";
import { EventVoiceChannelService, discordEventVoiceDeps } from "../modules/community/events/EventVoiceChannelService.js";
import { SlowmodeScheduleRepository } from "../infrastructure/database/moderation/SlowmodeScheduleRepository.js";
import { NewAccountReviewRepository } from "../infrastructure/database/moderation/NewAccountReviewRepository.js";
import { NewAccountReviewService } from "../modules/moderation/newAccounts/NewAccountReviewService.js";
import { loadNewAccountReviewConfig } from "../infrastructure/config/newAccountReview.js";
import { loadBanAppealConfig } from "../infrastructure/config/banAppeals.js";
import { BanAppealRepository } from "../infrastructure/database/moderation/BanAppealRepository.js";
import { BanAppealService } from "../modules/moderation/appeals/BanAppealService.js";
import { withDeadline } from "../shared/async/withDeadline.js";
import { sendMemberDm } from "../shared/discord/memberDm.js";
import { DmFallbackRepository } from "../infrastructure/database/members/DmFallbackRepository.js";
import { DmFallbackService, loadDmFallbackChannel } from "../modules/community/dm-fallback/dmFallback.js";
import { DailyTipRepository } from "../infrastructure/database/guides/DailyTipRepository.js";
import { LinkRuleRepository } from "../infrastructure/database/moderation/LinkRuleRepository.js";
import { MessageLogRepository } from "../infrastructure/database/messages/MessageLogRepository.js";
import { AllowedLinksService } from "../modules/moderation/allowed-links/AllowedLinksService.js";
import { loadAllowedLinksExemptRoles } from "../modules/moderation/allowed-links/allowedLinksDiscord.js";
import { DailyTipService } from "../modules/community/daily-tip/DailyTipService.js";
import { EventCheckInRepository } from "../infrastructure/database/events/EventCheckInRepository.js";
import { EventCheckInService } from "../modules/community/events/EventCheckInService.js";
import { EventResultsRepository } from "../infrastructure/database/events/EventResultsRepository.js";
import { EventResultsService } from "../modules/community/events/EventResultsService.js";
import { loadResultsChannel } from "../modules/community/events/eventResults.js";
import { loadCheckInChannel } from "../modules/community/events/eventCheckIn.js";
import { TIP_TOPICS, extractTips, loadDailyTipConfig } from "../modules/community/daily-tip/dailyTips.js";
import { fillGuideLinks, loadGuides } from "../modules/community/guides/guideLibrary.js";
import { serverLocale, translationsEnabled } from "../shared/discord/memberDm.js";
import { resolveLanguage } from "../shared/i18n/languages.js";
import { translate as translateText } from "../shared/i18n/botPhrases.js";
import { ensureRolePanel } from "../modules/community/roles/rolePanel.js";
import { ChatAvatarRepository } from "../infrastructure/database/chat/ChatAvatarRepository.js";
import { ChatAvatars } from "../modules/chat/ChatAvatars.js";
import { ChatCleanupRepository } from "../infrastructure/database/chat/ChatCleanupRepository.js";
import { ChatChannelCleanup } from "../modules/chat/ChatChannelCleanup.js";
import { DashboardReminderService } from "../modules/community/reminders/DashboardReminderService.js";
import { DashboardNoticeRepository } from "../infrastructure/database/reminders/DashboardNoticeRepository.js";
import { DashboardReminderClient } from "../infrastructure/http/dashboard/DashboardReminderClient.js";
import { ResourceReport } from "../modules/system/ResourceReport.js";
import { RuntimeMonitor } from "../modules/system/RuntimeMonitor.js";
import { enabledBotStatsSections } from "../modules/administration/control/botControlStats.js";
import { CommandCounters } from "../modules/system/CommandCounters.js";
import { CommandReplyTimes } from "../modules/system/CommandReplyTimes.js";
import { CommandUsageRecorder } from "../modules/system/CommandUsage.js";
import { commandReference } from "../modules/help/commandReference.js";
import { DashboardHeartbeat } from "../modules/system/DashboardHeartbeat.js";
import { BotModuleSwitches } from "../modules/system/BotModuleSwitches.js";
import { DashboardControlClient } from "../infrastructure/http/dashboard/DashboardControlClient.js";
import { BotControlRepository } from "../infrastructure/database/control/BotControlRepository.js";
import { DashboardAwardsClient } from "../infrastructure/http/dashboard/DashboardAwardsClient.js";
import { DashboardClubsClient } from "../infrastructure/http/dashboard/DashboardClubsClient.js";
import { DashboardGameAchievementsClient } from "../infrastructure/http/dashboard/DashboardGameAchievementsClient.js";
import { DashboardUnwrappedClient } from "../infrastructure/http/dashboard/DashboardUnwrappedClient.js";
import { runDashboardAction } from "../modules/system/dashboardJobs.js";
import { GuildDirectoryReporter } from "../modules/system/guildDirectory.js";
import { appliedSettingsRevision } from "../modules/system/settingOverrides.js";
import { DatabaseViewer } from "../modules/system/DatabaseViewer.js";
import { DashboardDatabaseClient } from "../infrastructure/http/dashboard/DashboardDatabaseClient.js";
import { DatabaseViewerRepository } from "../infrastructure/database/viewer/DatabaseViewerRepository.js";
import { checkStaffRoleMapping } from "../modules/system/staffRoleMapping.js";
import { isPrimaryShard } from "../shared/process/shardIdentity.js";
import { DashboardStatsFeed } from "../modules/system/DashboardStatsFeed.js";
import { ModerationFeed } from "../modules/moderation/feed/ModerationFeed.js";
import { PlayerReportRepository } from "../infrastructure/database/tickets/PlayerReportRepository.js";
import { DashboardPlayerReportsClient } from "../infrastructure/http/dashboard/DashboardPlayerReportsClient.js";
import { DashboardTicketTranscriptsClient } from "../infrastructure/http/dashboard/DashboardTicketTranscriptsClient.js";
import { TicketDeskService } from "../modules/tickets/desk/TicketDeskService.js";
import { DashboardTicketDeskClient } from "../infrastructure/http/dashboard/DashboardTicketDeskClient.js";
import { TicketTranscriptUploader } from "../modules/tickets/transcriptUpload.js";
import { PlayerReportService } from "../modules/tickets/reports/PlayerReportService.js";
import { DashboardModerationClient } from "../infrastructure/http/dashboard/DashboardModerationClient.js";
import { MemberLanguages } from "../modules/community/language/MemberLanguages.js";
import { MemberLanguageRepository } from "../infrastructure/database/members/MemberLanguageRepository.js";
import { PlayerLinkRecordRepository } from "../infrastructure/database/members/PlayerLinkRecordRepository.js";
import { PlayerLinkHistoryRepository } from "../infrastructure/database/members/PlayerLinkHistoryRepository.js";
import { WelcomeDmRepository } from "../infrastructure/database/welcome/WelcomeDmRepository.js";
import { WelcomeDmService } from "../modules/community/welcome/WelcomeDmService.js";
import { resolveWelcomeLinks, welcomeDmEnabled } from "../modules/community/welcome/welcomeDm.js";
import { retryWithBackoff } from "../shared/async/retryWithBackoff.js";
import { runMigrations, SchemaTooNewError } from "../infrastructure/database/migrations/MigrationRunner.js";
import { MIGRATIONS } from "../infrastructure/database/migrations/migrations.js";
import type { HoneypotConfig } from "../infrastructure/config/honeypot.js";
import type { LinkPreviewConfig } from "../infrastructure/config/linkPreviews.js";
import { LinkPreviewService } from "../modules/community/link-previews/LinkPreviewService.js";
import { PresenceAlertService } from "../modules/administration/presence-alerts/PresenceAlertService.js";
import type { PresenceAlertConfig } from "../infrastructure/config/presenceAlerts.js";
import { memberLanguage } from "../shared/discord/memberDm.js";
import { BotThreadRecordRepository } from "../infrastructure/database/threads/BotThreadRecordRepository.js";
import type { SuggestionConfig } from "../infrastructure/config/suggestions.js";
import { SuggestionRepository } from "../infrastructure/database/suggestions/SuggestionRepository.js";
import { SuggestionService } from "../modules/community/suggestions/SuggestionService.js";
import { SuggestionAutopilot } from "../modules/community/suggestions/SuggestionAutopilot.js";
import { GitHubActivityClient } from "../infrastructure/http/github/GitHubActivityClient.js";
import type { ChatbotConfig } from "../infrastructure/config/chatbot.js";
import type { TicketAssistantConfig } from "../infrastructure/config/ticketAssistant.js";
import { TicketAssistantService } from "../modules/tickets/assistant/TicketAssistantService.js";
import type { TicketRoutingConfig } from "../infrastructure/config/ticketRouting.js";
import { TicketWaitRepository } from "../infrastructure/database/tickets/TicketWaitRepository.js";
import { TicketWaitService, discordTicketWaitPoster } from "../modules/tickets/waits/TicketWaitService.js";
import { ChatbotRepository } from "../infrastructure/database/chatbot/ChatbotRepository.js";
import { ChatbotService } from "../modules/community/chatbot/ChatbotService.js";
import { WebLookupClient } from "../infrastructure/http/web/WebLookupClient.js";
import { WebDataClient } from "../infrastructure/http/web/WebDataClient.js";
import { LocalLanguageModel } from "../infrastructure/ai/LocalLanguageModel.js";
import { AiReleaseTranslator } from "../modules/changelog/aiReleaseTranslator.js";
import { AiMessageTranslator } from "../modules/community/translation/aiMessageTranslator.js";

type BotClient = ArrakisClient;

interface BotConfig {
  honeypot?: HoneypotConfig;
  music?: MusicConfig;
  voiceSetup?: VoiceSetupConfig;
  voicePanelPublic?: boolean;
  /** Request the privileged presence intent (stat counter status breakdown); off unless enabled. */
  presenceIntent?: boolean;
  /** DMs when a watched Discord account goes offline; needs presenceIntent. */
  presenceAlerts?: PresenceAlertConfig;
  chatBridge?: ChatBridgeConfig;
  levelingEnabled: boolean;
  levelRoles: Readonly<LevelRoleConfig>;
  staffApplications?: StaffApplicationConfig;
  suggestions?: SuggestionConfig;
  suggestionsGitHubToken?: string;
  chatbot?: ChatbotConfig;
  ticketAssistant?: TicketAssistantConfig;
  ticketRouting?: TicketRoutingConfig;
  gameChatAi?: GameChatAiConfig;
  guides?: GuidesConfig;
  patchNotes?: PatchNotesConfig;
  donationPanel?: DonationPanelConfig;
  serverSettingsPanel?: ServerSettingsPanelConfig;
  tradeRatesPanel?: TradeRatesPanelConfig;
  linkPreviews?: LinkPreviewConfig;
  donationThanks?: DonationThanksConfig;
  bountyClaims?: BountyClaimsConfig;
  bountyBoard?: BountyBoardConfig;
  marketReport?: MarketReportConfig;
  iceBuyback?: IceBuybackConfig;
  guildWarsReport?: GuildWarsReportConfig;
  supporterRole?: SupporterRoleConfig;
  logLevel?: string;
  duneConsoleApiKey: string;
  duneConsoleTimeoutMs?: number;
  duneConsoleUrl: string;
  discordToken: string;
  clientId?: string | null;
  allowedGuildIds?: readonly string[];
  advinApiKey?: string | null;
  advinApiUrl: string;
  duneDiscordAdapterToken?: string | null;
  duneDiscordLinkPanelChannelId?: string | null;
  duneDiscordBlueprintPanelChannelId?: string | null;
  baseImportPanelChannelId?: string | null;
  discordRolePanelChannelId?: string | null;
  discordVerifyChannelId?: string | null;
  discordRulesChannelId?: string | null;
  discordServerInfoChannelId?: string | null;
  discordFaqPanelChannelId?: string | null;
  discordWelcomePanelChannelId?: string;
  discordAnnouncementChannelId?: string | null;
  discordTicketPanelChannelId?: string | null;
  discordBotControlChannelId?: string | null;
  discordTicketCategoryId?: string | null;
  discordTicketTranscriptChannelId?: string | null;
  databaseUrl?: string | null;
  databaseSsl: boolean;
  databaseSslVerify?: boolean;
  databasePoolMax?: number;
  databaseBackgroundPoolMax?: number;
  databaseStatementTimeoutMs?: number;
  databaseSlowQueryMs?: number;
  messageArchiveRetentionDays?: number;
  runtimeMetricsIntervalSeconds?: number;
  healthFile?: string;
  resourceReportFile?: string;
  versionAnnouncementIntervalMinutes?: number;
  dashboardUrl?: string;
  dashboardApiToken?: string;
  interactionCooldownMs: number;
  rateLimitMaxEntries: number;
  duneDiscordAuditChannelId?: string | null;
  duneDiscordActivityLogChannelId?: string | null;
  logChannels?: LogChannels;
}

function createBotApplication(config: BotConfig) {
  const systemLogger = createLogger("SYSTEM", config.logLevel);
  const configLogger = createLogger("CONFIG", config.logLevel);
  const storageLogger = createLogger("STORAGE", config.logLevel);
  const discordLogger = createLogger("DISCORD", config.logLevel);

  systemLogger.header(`ARRAKIS CONTROL v${getBotVersion()}`, "Dune: Awakening Bot");

  const client = createClient(config.logLevel, config.presenceIntent ?? false, Boolean(config.chatbot?.directMessages));
  const metricsLogger = createLogger("METRICS", config.logLevel);
  const runtimeMonitor = new RuntimeMonitor({
    gatewayReady: () => client.isReady(),
    gatewayPingMs: () => (client.ws.ping >= 0 ? client.ws.ping : null),
    databasePing: config.databaseUrl ? () => client.tickets?.ping() ?? Promise.resolve() : undefined,
    poolStats: () => client.tickets?.stats() ?? { interactive: { total: 0, idle: 0, waiting: 0 }, background: { total: 0, idle: 0, waiting: 0 } },
    archiveBuffered: () => client.messageArchive?.bufferedCount ?? 0,
    openCircuits: () => [...client.duneApi.openCircuits.map((area) => `dune:${area}`), ...(client.convoyApi?.openCircuits ?? []).map((area) => `convoy:${area}`)],
    cachedMessages: () => client.channels.cache.reduce((total, channel) => total + (channel.isTextBased() ? channel.messages.cache.size : 0), 0),
  }, {
    intervalMs: (config.runtimeMetricsIntervalSeconds ?? 60) * 1_000,
    healthFile: config.healthFile,
    resources: config.resourceReportFile ? new ResourceReport(config.resourceReportFile) : undefined,
    info: (message) => metricsLogger.info(message),
    warn: (message) => metricsLogger.warn(message),
    debug: (message) => metricsLogger.debug(message),
  });

  configureIntegrations(client, config, (error, pool) => {
    runtimeMonitor.recordDatabaseError();
    storageLogger.warn(`A ${pool} PostgreSQL connection failed and was dropped; the next query reconnects. ${error.message}`);
  });
  client.rest.on("rateLimited", () => runtimeMonitor.recordRateLimit());
  client.runtimeMonitor = runtimeMonitor;
  // Commands and command errors since start (#95), sent with the dashboard check-in below.
  client.commandCounters = new CommandCounters();
  // Reply times per command over the last hour (#146), sent with the same check-in.
  client.commandReplyTimes = new CommandReplyTimes();
  // Command uses per day (#142), added to PostgreSQL once a minute by every shard; the stats feed below sends the last
  // 30 days. Only the primary shard prunes old days.
  client.commandUsage = client.tickets
    ? new CommandUsageRecorder(new CommandUsageRepository(client.tickets.backgroundPool), {
      intervalMs: 60_000,
      prune: isPrimaryShard(),
      warn: (message) => metricsLogger.warn(message),
      info: (message) => metricsLogger.info(message),
    })
    : undefined;
  // The dashboard's Service status page shows the bot from this once-a-minute check-in.
  const startedAt = new Date();
  const heartbeat = config.dashboardUrl && config.dashboardApiToken
    ? new DashboardHeartbeat(new DashboardHeartbeatClient(config.dashboardUrl, config.dashboardApiToken), {
      intervalMs: 60_000,
      snapshot: () => runtimeMonitor.snapshot(),
      extras: () => ({
        version: getBotVersion(),
        startedAt,
        chatBridge: { configured: Boolean(client.chatBridge), connected: client.chatBridge?.isConnected() ?? false },
        music: { configured: Boolean(client.music), connected: client.music?.nodeAvailable() ?? false },
        commands: client.commandCounters?.totals(),
        replies: client.commandReplyTimes?.report(),
      }),
      warn: (message) => metricsLogger.warn(message),
      info: (message) => metricsLogger.info(message),
    })
    : undefined;

  // Staff pause or resume modules on the dashboard's Discord bot page; every shard pulls the switches (the
  // dashboard never calls the bot) and keeps the last ones in PostgreSQL for restarts while the dashboard is down.
  const controlClient = config.dashboardUrl && config.dashboardApiToken ? new DashboardControlClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  // Jobs from the Bot page (panel refreshes, announcements, restart) run on the primary shard once it is ready.
  client.moduleSwitches = new BotModuleSwitches(
    controlClient,
    client.tickets ? new BotControlRepository(client.tickets.pool) : undefined,
    {
      intervalMs: 15_000,
      version: () => getBotVersion(),
      configured: () => ({
        chatbot: Boolean(client.chatbot),
        "ticket-assistant": Boolean(client.ticketAssistant),
        leveling: Boolean(client.leveling),
        suggestions: Boolean(client.suggestions),
        "music-requests": Boolean(client.music),
        honeypot: Boolean(client.honeypot),
      }),
      warn: (message) => metricsLogger.warn(message),
      info: (message) => metricsLogger.info(message),
      takesActions: () => isPrimaryShard() && client.isReady(),
      runAction: (action) => runDashboardAction(client, action, controlClient && ((id) => controlClient.file(id))),
      appliedSettingsRevision,
    },
  );
  // The Bot page's channel and role pickers read this list (shard 0, every five minutes).
  const guildDirectory = controlClient
    ? new GuildDirectoryReporter(client, controlClient, { warn: (message) => metricsLogger.warn(message), info: (message) => metricsLogger.info(message) })
    : undefined;

  // Owners browse this bot's PostgreSQL read-only from the dashboard's Database page: shard 0 pulls their requests
  // (the dashboard never calls the bot or connects to PostgreSQL) and answers from the background pool.
  const databaseViewer = config.dashboardUrl && config.dashboardApiToken && client.tickets && isPrimaryShard()
    ? new DatabaseViewer(new DashboardDatabaseClient(config.dashboardUrl, config.dashboardApiToken), new DatabaseViewerRepository(client.tickets.backgroundPool), {
      version: () => getBotVersion(),
      warn: (message) => storageLogger.warn(message),
      info: (message) => storageLogger.info(message),
    })
    : undefined;

  // The dashboard's moderator, admin and owner dashboards show these counts (numbers only, every five minutes).
  const statsFeed = config.dashboardUrl && config.dashboardApiToken
    ? new DashboardStatsFeed(new DashboardStatsClient(config.dashboardUrl, config.dashboardApiToken), {
      intervalMs: 5 * 60_000,
      firstDelayMs: 90_000,
      version: () => getBotVersion(),
      members: async () => {
        const guilds = [...client.guilds.cache.values()];
        if (guilds.length === 0) return null;
        const total = guilds.reduce((sum, guild) => sum + (guild.memberCount ?? 0), 0);
        let online: number | null = null;
        if (guilds.length <= 3) {
          const counted = await Promise.all(guilds.map((guild) => client.guilds.fetch({ guild: guild.id, withCounts: true, force: true }).then((fresh) => fresh.approximatePresenceCount ?? null).catch(() => null)));
          online = counted.every((value) => value !== null) ? counted.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
        }
        return { total, online };
      },
      sections: () => {
        if (!client.tickets) return Promise.reject(new Error("no database"));
        return new BotStatsRepository(client.tickets.backgroundPool, () => commandReference().keys()).read(enabledBotStatsSections(client), (section, error) => metricsLogger.debug(`Bot stats: ${section} could not be read: ${error instanceof Error ? error.message : String(error)}`));
      },
      warn: (message) => metricsLogger.warn(message),
      info: (message) => metricsLogger.info(message),
    })
    : undefined;

  systemLogger.info("[01] Loading commands, events and integrations.");

  configLogger.info(
    `Links:${client.discordAdapter ? "on" : "off"} | Chat:${client.chatBridge ? "on" : "off"} | Voice:${client.voiceRooms ? "on" : "off"} | Music:${client.music ? "on" : "off"} | Levels:${client.leveling ? "on" : "off"} | Suggestions:${client.suggestions ? "on" : "off"} | Chatbot:${client.chatbot ? client.chatbot.config.access : "off"} | Ticket helper:${client.ticketAssistant ? "on" : "off"} | Archive:${client.messageArchive ? "on" : "off"} | Honeypot:${client.honeypot ? client.honeypot.config.action : "off"}`,
  );
  configLogger.info(client.honeypot ? `Honeypot enabled: action=${client.honeypot.config.action}, channel=${client.honeypot.config.channelId}.` : "Honeypot disabled: configure HONEYPOT_CHANNEL_ID and HONEYPOT_LOG_CHANNEL_ID to enable the panel.");

  let isShuttingDown = false;

  async function start(): Promise<void> {
    storageLogger.info("[02] Preparing persistent state.");
    // Every initializer is idempotent, so an unreachable database is retried with backoff
    // instead of crash-looping the container.
    await retryWithBackoff(async () => {
      if (client.tickets) {
        await runMigrations(client.tickets.pool, MIGRATIONS, { info: (message) => storageLogger.info(message) });
        await client.tickets.initialize();
        await client.playerReports?.initialize();
        storageLogger.debug("PostgreSQL ticket storage is ready.");
      }
      await client.voiceRooms?.initialize();
      await client.music?.initialize();
      await client.musicPlaylists?.initialize();
      await client.friends?.initialize();
      await client.gifts?.initialize();
      await client.crowdAlerts?.initialize();
      await client.dataCleanup?.initialize();
      await client.commandUsage?.initialize();
      await client.stormReminders?.initialize();
      await client.leveling?.initialize();
      await client.staffApplications?.initialize();
      await client.suggestions?.initialize();
      await client.chatbot?.initialize();
      await client.ticketAssistant?.initialize();
      await client.ticketWaits?.initialize();
      await client.reminders?.initialize();
      await client.giveaways?.initialize();
      await client.polls?.initialize();
      await client.selfRoles?.initialize();
      await client.stickyMessages?.initialize();
      await client.warnings?.initialize();
      await client.moderationCases?.initialize();
      await client.cannedAnswers?.initialize();
      await client.tempRoles?.initialize();
      await client.raidMode?.initialize();
      await client.slowmodeSchedules?.initialize();
      await client.eventVoiceChannels?.initialize();
      await client.monthlyLeaderboards?.initialize();
      await client.newAccountReview?.initialize();
      await client.banAppeals?.initialize();
      await client.guildRoles?.initialize();
      await client.guildChatChannels?.initialize();
      await client.factionRoles?.initialize();
      await client.lfg?.initialize();
      await client.lfgTemplates?.initialize();
      await client.chatAvatars?.initialize();
      await client.chatCleanup?.initialize();
      await client.guideForums?.initialize();
      await client.patchNotes?.initialize();
      await client.dashboardReminders?.initialize();
      await client.donationThanks?.initialize();
      await client.bountyClaimPosts?.initialize();
      await client.marketReportPosts?.initialize();
      await client.guildWarsReportPosts?.initialize();
      await client.autoModSummary?.initialize();
      await client.newYearCountdown?.initialize();
      await client.pvpKillFeed?.initialize();
      await client.twitchAnnouncer?.initialize();
      await client.linkReminder?.initialize();
      await client.hallOfFamePosts?.initialize();
      await client.gameNews?.initialize();
      await client.supporterRole?.initialize();
      await client.memberLanguages?.initialize();
      await client.playerLinkRecords?.initialize();
      await client.dmFallback?.initialize();
      await client.dailyTips?.initialize();
      await client.eventCheckIns?.initialize();
      await client.eventResults?.initialize();
      await client.chatRelaySettings?.initialize();
      await client.gameBroadcasts?.initialize();
      await client.allowedLinks?.initialize();
      await client.playerLinkHistory?.initialize();
      await client.welcomeDms?.initialize();
      await client.messageArchive?.initialize();
      await client.moduleSwitches?.initialize();
    }, {
      shouldStop: () => isShuttingDown,
      retryIf: (error) => !(error instanceof SchemaTooNewError),
      onRetry: (error, attempt, delayMs) => storageLogger.warn(`PostgreSQL is not ready (attempt ${attempt}); retrying in ${Math.round(delayMs / 1_000)}s. ${error instanceof Error ? error.message : String(error)}`),
    });
    const archiveLogger = createLogger("MESSAGE ARCHIVE", config.logLevel);
    client.messageArchive?.start((message, error) => archiveLogger.error(message, error), config.messageArchiveRetentionDays ?? 0);
    if (client.chatAvatars) {
      const avatarLogger = createLogger("CHAT BRIDGE", config.logLevel);
      void client.chatAvatars.selfCheck().then((check) => (check.ok ? avatarLogger.info(check.message) : avatarLogger.warn(check.message)));
    }
    await client.honeypot?.initialize();

    storageLogger.info(`${client.tickets ? "PostgreSQL initialized" : "Not configured"}.`);
    configLogger.debug(`Dune Console API key configured; ${client.duneApi.endpoints.length} endpoints catalogued.`);
    discordLogger.info("[03] Connecting to the gateway.");

    await client.login(config.discordToken);
    runtimeMonitor.start();
    heartbeat?.start();
    client.moduleSwitches?.start();
    guildDirectory?.start();
    databaseViewer?.start();
    statsFeed?.start();
    client.commandUsage?.start();
    client.moderationFeed?.start();
    // Every shard answers interactions, so every shard keeps the picked languages (#115).
    if (client.dashboardLanguage) client.memberLanguages?.startPickedSync(client.dashboardLanguage);
    // Verdicts the dashboard missed are retried by one shard only.
    if (isPrimaryShard()) client.playerReports?.start();
    // Once per start on shard 0: warn when a bot staff role gives no dashboard access (guides/staff-roles.md).
    if (config.dashboardUrl && config.dashboardApiToken && isPrimaryShard()) {
      const staffRoles = new DashboardStaffRolesClient(config.dashboardUrl, config.dashboardApiToken);
      void checkStaffRoleMapping({
        load: () => staffRoles.getStaffRoles(),
        env: process.env,
        warn: (message) => configLogger.warn(message),
        info: (message) => configLogger.info(message),
        debug: (message) => configLogger.debug(message),
      });
    }

    discordLogger.debug("Discord login request completed.");
  }

  async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (isShuttingDown) {
      return;
    }

    isShuttingDown = true;

    systemLogger.debug(`Received ${signal}; starting graceful shutdown.`);

    runtimeMonitor.stop();
    heartbeat?.stop();
    client.moduleSwitches?.stop();
    guildDirectory?.stop();
    databaseViewer?.stop();
    statsFeed?.stop();
    // Stores the last minute of command counts; a database that is already gone only loses that minute.
    await client.commandUsage?.stop().catch(() => undefined);
    client.playerReports?.stop();
    if (client.moderationFeed) {
      client.moderationFeed.stop();
      await client.moderationFeed.flush().catch(() => undefined);
    }
    if (client.auditLogInterval) clearInterval(client.auditLogInterval);
    if (client.presenceInterval) clearInterval(client.presenceInterval);
    client.presenceAlerts?.stop();
    client.memberLanguages?.stopPickedSync();
    if (client.versionAnnouncementInterval) clearInterval(client.versionAnnouncementInterval);
    if (client.stormAnnouncementInterval) clearInterval(client.stormAnnouncementInterval);
    if (client.leaderboardPanelInterval) clearInterval(client.leaderboardPanelInterval);
    if (client.playerActivityInterval) clearInterval(client.playerActivityInterval);
    if (client.friendAlertInterval) clearInterval(client.friendAlertInterval);
    if (client.tempRoleInterval) clearInterval(client.tempRoleInterval);
    if (client.crowdAlertInterval) clearInterval(client.crowdAlertInterval);
    if (client.dataCleanupInterval) clearInterval(client.dataCleanupInterval);
    client.crashReports?.stop();
    if (client.stormReminderInterval) clearInterval(client.stormReminderInterval);
    if (client.statCountersInterval) clearInterval(client.statCountersInterval);
    if (client.mapStatusLogInterval) clearInterval(client.mapStatusLogInterval);
    if (client.stormCountdownInterval) clearInterval(client.stormCountdownInterval);
    if (client.rebootAlertInterval) clearInterval(client.rebootAlertInterval);
    if (client.spiceAlertInterval) clearInterval(client.spiceAlertInterval);
    if (client.healthAlertInterval) clearInterval(client.healthAlertInterval);
    if (client.weeklyRecapInterval) clearInterval(client.weeklyRecapInterval);
    if (client.monthlyRecapInterval) clearInterval(client.monthlyRecapInterval);
    if (client.serverInfoRefreshInterval) clearInterval(client.serverInfoRefreshInterval);
    if (client.rulesRefreshInterval) clearInterval(client.rulesRefreshInterval);
    if (client.tradeRatesInterval) clearInterval(client.tradeRatesInterval);
    if (client.duplicateThreadCheckTimer) clearTimeout(client.duplicateThreadCheckTimer);
    if (client.botControlStatsInterval) clearInterval(client.botControlStatsInterval);
    stopHoneypotRename(client);

    // Dev note: Share one stop promise; asking the DJ twice does not make teardown a duet.
    const stopMusic = client.music?.stop() ?? Promise.resolve();
    client.leveling?.stop();
    client.suggestions?.stop();
    client.chatbot?.stop();
    client.ticketAssistant?.stop();
    client.ticketWaits?.stop();
    client.ticketDesk?.stop();
    client.reminders?.stop();
    client.giveaways?.stop();
    client.polls?.stop();
    client.lfg?.stop();
    client.raidMode?.stop();
    client.slowmodeSchedules?.stop();
    client.eventVoiceChannels?.stop();
    client.dailyTips?.stop();
    client.eventCheckIns?.stop();
    client.eventResults?.stop();
    client.chatRelaySettings?.stop();
    client.guildRoles?.stop();
    client.guildRosterPosts?.stop();
    client.guildChatChannels?.stop();
    client.factionRoles?.stop();
    client.selfRoles?.destroy();
    client.stickyMessages?.stop();
    client.guideForums?.stop();
    client.patchNotes?.stop();
    client.dashboardReminders?.stop();
    client.donationThanks?.stop();
    client.bountyClaimPosts?.stop();
    client.bountyBoard?.stop();
    client.iceBuyback?.stop();
    client.marketReportPosts?.stop();
    client.guildWarsReportPosts?.stop();
    client.autoModSummary?.stop();
    client.newYearCountdown?.stop();
    client.pvpKillFeed?.stop();
    client.twitchAnnouncer?.stop();
    client.linkReminder?.stop();
    client.hallOfFamePosts?.stop();
    client.gameNews?.stop();
    client.supporterRole?.stop();
    await cleanupResources(
      [
        { name: "RabbitMQ chat bridge", run: () => client.chatBridge?.stop() },
        {
          name: "music and Discord client",
          run: async () => {
            try {
              await stopMusic;
            } finally {
              await client.destroy();
            }
          },
        },
        {
          name: "voice rooms and PostgreSQL connection pool",
          run: async () => {
            try {
              await client.messageArchive?.stop();
              await client.voiceRooms?.stop();
            } finally {
              try {
                await stopMusic;
              } finally {
                await client.tickets?.close();
              }
            }
          },
        },
      ],
      (name, error) => systemLogger.error(`Unable to close the ${name} cleanly.`, error),
      () => systemLogger.warn("Graceful shutdown timed out; forcing process exit."),
    );

    process.exitCode = exitCode;
  }

  return {
    client,
    start,
    shutdown,
  };
}

function createClient(logLevel?: string, presenceIntent = false, directMessages = false): BotClient {
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildModeration];
  // Privileged: Discord refuses the login if it is requested but not switched on in the Developer Portal, so it is opt-in.
  if (presenceIntent) intents.push(GatewayIntentBits.GuildPresences);
  // Direct messages reach the bot only for the chatbot (#56, CHATBOT_DMS); every other message listener ignores DMs.
  // Not privileged, so no Developer Portal switch is needed. Partials.Channel (below) lets DM channels arrive uncached.
  if (directMessages) intents.push(GatewayIntentBits.DirectMessages);
  return new ArrakisClient({
    intents,
    partials: [Partials.Channel, Partials.Message, Partials.User],
    // Generated and external text must never ping; intentional pings opt in per message.
    allowedMentions: { parse: [] },
    // Bound per-channel message caches; edit and delete history comes from the PostgreSQL archive.
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 100 }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      messages: { interval: 300, lifetime: 1_800 },
    },
    logger: { instance: createSapphireLogger("SAPPHIRE", logLevel) },
  });
}

/** Offline alerts need the presence intent: without it Discord sends no presence updates, so warn instead of waiting forever. */
function createPresenceAlerts(client: BotClient, config: BotConfig): PresenceAlertService | undefined {
  if (!config.presenceAlerts) return undefined;
  const logger = createLogger("PRESENCE ALERTS", config.logLevel);
  if (!config.presenceIntent) {
    logger.warn("PRESENCE_ALERT_USER_IDS is set but DISCORD_PRESENCE_INTENT is off, so offline alerts are off.");
    return undefined;
  }
  return new PresenceAlertService(config.presenceAlerts, {
    guildId: config.allowedGuildIds?.[0] ?? null,
    sendDm: async (recipientId, content) => {
      const user = await client.users.fetch(recipientId);
      await user.send({ content, allowedMentions: { parse: [] } });
    },
    languageFor: (recipientId) => memberLanguage(client, recipientId),
    info: (message) => logger.info(message),
    warn: (message, error) => logger.warn(message, error),
  });
}

function configureIntegrations(client: BotClient, config: BotConfig, onDatabaseConnectionError: DatabasePoolOptions["onConnectionError"]): void {
  client.allowedGuildIds = config.allowedGuildIds ?? [];
  client.duneApi = new DuneApi(config.duneConsoleUrl, config.duneConsoleApiKey, { timeoutMs: config.duneConsoleTimeoutMs });
  if (config.chatBridge) {
    const chatNames = new ChatPlayerNames(client.duneApi);
    const chatLogger = createLogger("CHAT BRIDGE", config.logLevel);
    client.chatBridge = new DiscordGameChatBridge(
      client,
      config.chatBridge,
      (message) => chatLogger.warn(message),
      (message) => chatLogger.info(message),
      process.env.OWNER_ROLE_ID,
      chatNames.resolve,
    );
    if (config.gameChatAi && config.chatbot) {
      const bridge = client.chatBridge;
      const ai = config.gameChatAi;
      const duneApi = client.duneApi;
      // The chatbot is created further down; the assistant asks for it on each question.
      bridge.attachAssistant(new GameChatAssistant(ai, {
        answerer: () => client.chatbot,
        guildFor: (place) => bridge.guildForPlace(place),
        playerName: chatNames.resolve,
        say: (place, text) => bridge.sayInGame(place, text),
        mirror: (place, speaker, text) => bridge.mirrorToDiscord(place, speaker, text),
        warn: (message) => chatLogger.warn(message),
      }), ai.guildChat ? {
        guildIds: () => (ai.guildIds.length ? Promise.resolve([...ai.guildIds]) : listGameGuildIds(duneApi)),
        refreshMs: 10 * 60_000,
      } : undefined);
      chatLogger.info(`Game chat AI is on: players can start a ${ai.guildChat ? "map or guild" : "map"} chat message with "${ai.trigger}" to ask the chatbot.`);
    }
  }
  client.convoyApi = config.advinApiKey ? new ConvoyClient(config.advinApiUrl, config.advinApiKey) : null;
  client.discordAdapter = config.duneDiscordAdapterToken ? new DiscordAdapterClient(config.duneConsoleUrl, config.duneDiscordAdapterToken) : null;
  client.discordAdapterLinkPanelChannelId = config.duneDiscordLinkPanelChannelId ?? undefined;
  client.discordAdapterBlueprintPanelChannelId = config.duneDiscordBlueprintPanelChannelId ?? undefined;
  client.baseImportPanelChannelId = config.baseImportPanelChannelId ?? undefined;
  client.discordRolePanelChannelId = config.discordRolePanelChannelId ?? undefined;
  client.discordVerifyChannelId = config.discordVerifyChannelId ?? undefined;
  client.discordRulesChannelId = config.discordRulesChannelId ?? undefined;
  client.discordServerInfoChannelId = config.discordServerInfoChannelId ?? undefined;
  client.discordFaqPanelChannelId = config.discordFaqPanelChannelId ?? undefined;
  client.discordWelcomePanelChannelId = config.discordWelcomePanelChannelId;
  client.donationPanel = config.donationPanel;
  client.serverSettingsPanel = config.serverSettingsPanel;
  client.tradeRatesPanel = config.tradeRatesPanel;
  client.discordAnnouncementChannelId = config.discordAnnouncementChannelId ?? undefined;
  client.discordTicketPanelChannelId = config.discordTicketPanelChannelId ?? undefined;
  client.discordBotControlChannelId = config.discordBotControlChannelId ?? undefined;
  client.discordTicketCategoryId = config.discordTicketCategoryId ?? undefined;
  client.discordTicketTranscriptChannelId = config.discordTicketTranscriptChannelId ?? undefined;
  const databaseLogger = createLogger("DATABASE", config.logLevel);
  // Dev note: One PostgreSQL pool waters tickets, rooms, levels, and music—water discipline applies to sockets too.
  client.tickets = config.databaseUrl ? new TicketRepository(config.databaseUrl, config.databaseSsl, config.databaseSslVerify ?? true, {
    max: config.databasePoolMax, backgroundMax: config.databaseBackgroundPoolMax, statementTimeoutMs: config.databaseStatementTimeoutMs,
    onConnectionError: onDatabaseConnectionError,
    slowQueryMs: config.databaseSlowQueryMs,
    onSlowQuery: (milliseconds, sql) => databaseLogger.warn(`Slow database query (${milliseconds} ms): ${sql}`),
  }) : null;
  client.dashboardChangelog = config.dashboardUrl ? new DashboardChangelogClient(config.dashboardUrl) : undefined;
  client.dashboardRoadmap = config.dashboardUrl ? new DashboardRoadmapClient(config.dashboardUrl) : undefined;
  client.dashboardAdvent = config.dashboardUrl ? new DashboardAdventClient(config.dashboardUrl) : undefined;
  client.dashboardWeekly = config.dashboardUrl && config.dashboardApiToken ? new DashboardWeeklyClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardHallOfFame = config.dashboardUrl && config.dashboardApiToken ? new DashboardHallOfFameClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardFactions = config.dashboardUrl && config.dashboardApiToken ? new DashboardFactionsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardSpice = config.dashboardUrl && config.dashboardApiToken ? new DashboardSpiceClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardPopulation = config.dashboardUrl && config.dashboardApiToken ? new DashboardPopulationClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardServerConfig = config.dashboardUrl && config.dashboardApiToken ? new DashboardServerConfigClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardRules = config.dashboardUrl && config.dashboardApiToken ? new DashboardRulesClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardEvents = config.dashboardUrl && config.dashboardApiToken ? new DashboardEventsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardAwards = config.dashboardUrl && config.dashboardApiToken ? new DashboardAwardsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardGameAchievements = config.dashboardUrl && config.dashboardApiToken ? new DashboardGameAchievementsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardUnwrapped = config.dashboardUrl && config.dashboardApiToken ? new DashboardUnwrappedClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardClubs = config.dashboardUrl && config.dashboardApiToken ? new DashboardClubsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardJobs = config.dashboardUrl && config.dashboardApiToken ? new DashboardJobsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardBases = config.dashboardUrl && config.dashboardApiToken ? new DashboardBasesClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardWhereami = config.dashboardUrl && config.dashboardApiToken ? new DashboardWhereamiClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  // `/language` (#115) and the picked-language sync: the member's choice lives on the dashboard account.
  client.dashboardLanguage = config.dashboardUrl && config.dashboardApiToken ? new DashboardLanguageClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardDmSettings = config.dashboardUrl && config.dashboardApiToken ? new DashboardDmSettingsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardMarketHistory = config.dashboardUrl && config.dashboardApiToken ? new DashboardMarketHistoryClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardBank = config.dashboardUrl && config.dashboardApiToken ? new DashboardBankClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardTrades = config.dashboardUrl && config.dashboardApiToken ? new DashboardTradeClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardStreaks = config.dashboardUrl && config.dashboardApiToken ? new DashboardStreaksClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardSeason = config.dashboardUrl && config.dashboardApiToken ? new DashboardSeasonClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardGuildOverview = config.dashboardUrl && config.dashboardApiToken ? new DashboardGuildOverviewClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardMarketWatch = config.dashboardUrl && config.dashboardApiToken ? new DashboardMarketWatchClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardBounties = config.dashboardUrl && config.dashboardApiToken ? new DashboardBountyClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.dashboardBaseBackups = config.dashboardUrl && config.dashboardApiToken ? new DashboardBaseBackupsClient(config.dashboardUrl, config.dashboardApiToken) : undefined;
  client.panelStorage = client.tickets ? new PanelRepository(client.tickets.pool) : undefined;
  client.tradePrices = client.tickets ? new TradePriceRepository(client.tickets.pool) : new InMemoryTradePriceStorage();
  client.releaseAnnouncements = client.tickets ? new ReleaseAnnouncementRepository(client.tickets.pool) : undefined;
  client.threadRecords = client.tickets ? new BotThreadRecordRepository(client.tickets.pool) : undefined;
  const linkPreviewLogger = createLogger("LINK PREVIEWS", config.logLevel);
  client.linkPreviews = config.linkPreviews && (config.linkPreviews.threads !== "off" || config.linkPreviews.messages !== "off")
    ? new LinkPreviewService(config.linkPreviews, { debug: (message) => linkPreviewLogger.debug(message), warn: (message) => linkPreviewLogger.warn(message) })
    : undefined;
  client.presenceAlerts = createPresenceAlerts(client, config);
  client.honeypot = config.honeypot ? new HoneypotService(client, config.honeypot, client.tickets ? new HoneypotRepository(client.tickets.pool) : undefined) : undefined;
  client.voiceRooms = client.tickets ? new VoiceService(client, new VoiceRepository(client.tickets.pool), config.voicePanelPublic ?? true, config.voiceSetup) : undefined;
  const reminderLogger = createLogger("REMINDERS", config.logLevel);
  client.reminders = client.tickets ? new ReminderService(client, new ReminderRepository(client.tickets.pool), { error: (message, error) => reminderLogger.error(message, error) }) : undefined;
  const giveawayLogger = createLogger("GIVEAWAYS", config.logLevel);
  client.giveaways = client.tickets ? new GiveawayService(client, new GiveawayRepository(client.tickets.pool), { error: (message, error) => giveawayLogger.error(message, error) }) : undefined;
  // Community polls (#104): votes in PostgreSQL; snapshots go to the dashboard's Community events page when it is set up.
  const pollLogger = createLogger("POLLS", config.logLevel);
  client.polls = client.tickets
    ? new PollService(client, new PollRepository(client.tickets.pool), { warn: (message) => pollLogger.warn(message), error: (message, error) => pollLogger.error(message, error) }, config.dashboardUrl && config.dashboardApiToken ? new DashboardPollsClient(config.dashboardUrl, config.dashboardApiToken) : undefined)
    : undefined;
  const lfgLogger = createLogger("LFG", config.logLevel);
  client.lfg = client.tickets ? new LfgService(client, new LfgRepository(client.tickets.pool), { warn: (message, error) => lfgLogger.warn(message, error) }) : undefined;
  client.lfgTemplates = client.tickets ? new LfgTemplateService(new LfgTemplateRepository(client.tickets.pool)) : undefined;
  const roleLogger = createLogger("ROLES", config.logLevel);
  client.selfRoles = new SelfRoleService(client, client.tickets ? new SelfRoleRepository(client.tickets.pool) : undefined, () => ensureRolePanel(client, client.discordRolePanelChannelId), { warn: (message, error) => roleLogger.warn(message, error) });
  const stickyLogger = createLogger("STICKY", config.logLevel);
  client.stickyMessages = client.tickets ? new StickyMessageService(discordStickyGateway(client), new StickyMessageRepository(client.tickets.pool), { warn: (message, error) => stickyLogger.warn(message, error) }) : undefined;
  // Each game player keeps one Dune icon of their own on relayed chat; the dashboard serves the pictures.
  if (client.chatBridge && client.tickets && config.dashboardUrl && config.chatBridge?.webhooks !== false) {
    const avatarLogger = createLogger("CHAT BRIDGE", config.logLevel);
    client.chatAvatars = new ChatAvatars(new ChatAvatarRepository(client.tickets.pool), config.dashboardUrl, (message) => avatarLogger.warn(message));
    client.chatBridge.attachAvatars(client.chatAvatars);
  } else if (client.chatBridge) {
    const reason = config.chatBridge?.webhooks === false ? "CHAT_BRIDGE_WEBHOOKS is off" : !client.tickets ? "PostgreSQL (DATABASE_URL) is not set" : "DASHBOARD_URL is not set";
    createLogger("CHAT BRIDGE", config.logLevel).info(`Player icons are off because ${reason}; relayed game chat uses plain avatars.`);
  }
  // One-time sweep of the old "**[Map] Player:**" relay lines from the bridge channels.
  if (client.chatBridge && client.tickets && config.chatBridge?.cleanup !== false) {
    const cleanupLogger = createLogger("CHAT BRIDGE", config.logLevel);
    client.chatCleanup = new ChatChannelCleanup(client, new ChatCleanupRepository(client.tickets.pool), { info: (message) => cleanupLogger.info(message), warn: (message) => cleanupLogger.warn(message) });
  }
  // Each member's last Discord language, so DMs and reminders the bot sends on its own use it.
  const languageLogger = createLogger("LANGUAGES", config.logLevel);
  client.memberLanguages = new MemberLanguages(client.tickets ? new MemberLanguageRepository(client.tickets.pool) : null, { warn: (message) => languageLogger.warn(message), info: (message) => languageLogger.info(message) });
  // Channel notices when a DM can't reach a member (#116): one quiet mention per member per hour in
  // DM_FALLBACK_CHANNEL_ID. Needs DATABASE_URL for the hourly limit and the members' on/off choice.
  const dmFallbackLogger = createLogger("DM FALLBACK", config.logLevel);
  client.dmFallback = client.tickets
    ? new DmFallbackService(new DmFallbackRepository(client.tickets.pool), {
      post: async (channelId, userId, payload) => {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        const guild = channel && "guild" in channel ? channel.guild : null;
        if (!channel?.isSendable() || !guild || !client.allowedGuildIds.includes(guild.id)) return "unavailable";
        // A mention in a server the member is not in helps nobody.
        if (!(await guild.members.fetch(userId).catch(() => null))) return "unavailable";
        await channel.send(payload);
        return "sent";
      },
      language: (userId) => memberLanguage(client, userId),
    }, loadDmFallbackChannel(), { info: (message) => dmFallbackLogger.info(message), warn: (message, error) => dmFallbackLogger.warn(message, error) })
    : undefined;
  // When members linked through the bot, for staff link status in /userinfo (#112). Needs DATABASE_URL.
  client.playerLinkRecords = client.tickets ? new PlayerLinkRecordRepository(client.tickets.pool) : undefined;
  // Which characters each member linked, switched to and unlinked, for staff in /userinfo (#65). Needs DATABASE_URL.
  client.playerLinkHistory = client.tickets ? new PlayerLinkHistoryRepository(client.tickets.pool) : undefined;
  // Bans, kicks, timeouts and AutoMod actions go to the dashboard's member histories for staff.
  const moderationLogger = createLogger("MODERATION", config.logLevel);
  client.moderationFeed = config.dashboardUrl && config.dashboardApiToken
    ? new ModerationFeed(new DashboardModerationClient(config.dashboardUrl, config.dashboardApiToken), (guildId) => client.allowedGuildIds.length === 0 || client.allowedGuildIds.includes(guildId), {
      warn: (message) => moderationLogger.warn(message),
      info: (message) => moderationLogger.info(message),
    })
    : undefined;
  // Case numbers for staff moderation actions (#128).
  client.moderationCases = client.tickets ? new ModerationCaseRepository(client.tickets.pool) : undefined;
  // Saved staff answers (#215) and roles that end on their own (#212).
  client.cannedAnswers = client.tickets ? new CannedAnswerRepository(client.tickets.pool) : undefined;
  client.tempRoles = client.tickets ? new TempRoleRepository(client.tickets.pool) : undefined;
  // Warning points (#53): stored in PostgreSQL, sent to the dashboard member history through the moderation feed.
  client.warnings = client.tickets
    ? new WarningService(new WarningRepository(client.tickets.pool), loadWarningConfig(), client.moderationFeed, async (member, lines) => {
      await withDeadline(sendMemberDm(client, member, { content: lines.join("\n"), allowedMentions: { parse: [] } }), 2_000);
      return true;
    }, { warn: (message) => moderationLogger.warn(message) })
    : undefined;
  // Raid mode (#79): what it changed lives in PostgreSQL so ending it after a restart still puts everything back.
  client.raidMode = client.tickets
    ? new RaidModeService(new RaidModeRepository(client.tickets.pool), { info: (message) => moderationLogger.info(message), warn: (message, error) => moderationLogger.warn(message, error) })
    : undefined;
  // Allowed links per channel (#108): rules live in PostgreSQL and are cached in memory for the message check.
  client.allowedLinksExemptRoles = loadAllowedLinksExemptRoles();
  client.allowedLinks = client.tickets
    ? new AllowedLinksService(new LinkRuleRepository(client.tickets.pool), {
      language: (userId) => memberLanguage(client, userId),
      log: (title, lines) => client.auditLogger.send(title, lines, [], "automod"),
    }, { warn: (message, error) => moderationLogger.warn(message, error) })
    : undefined;
  // Scheduled slow mode (#107): whether a schedule holds its channel lives in PostgreSQL, so a restart mid-window still ends it.
  client.slowmodeSchedules = client.tickets
    ? new SlowmodeScheduleService(new SlowmodeScheduleRepository(client.tickets.pool), discordSlowmodeDeps(client), { info: (message) => moderationLogger.info(message), warn: (message, error) => moderationLogger.warn(message, error) })
    : undefined;
  // Event voice channels (#52): claims live in PostgreSQL so a restart never opens a second channel for one event.
  const eventVoiceConfig = loadEventVoiceChannelsConfig();
  const eventsLogger = createLogger("EVENTS", config.logLevel);
  if (eventVoiceConfig && !client.tickets) eventsLogger.warn("Event voice channels are off: they need DATABASE_URL.");
  client.eventVoiceChannels = eventVoiceConfig && client.tickets
    ? new EventVoiceChannelService(eventVoiceConfig, new EventVoiceChannelRepository(client.tickets.pool), discordEventVoiceDeps(client), { info: (message) => eventsLogger.info(message), warn: (message, error) => eventsLogger.warn(message, error) })
    : undefined;
  // Monthly leaderboard recap (#59): the month-start snapshots live in PostgreSQL so a restart never loses or retakes one.
  client.monthlyLeaderboards = client.tickets ? new MonthlyLeaderboardRepository(client.tickets.pool) : undefined;
  // Ban appeals (#54): bans and appeals live in PostgreSQL, so an appeal button sent before a restart still works.
  const banAppealConfig = loadBanAppealConfig();
  if (banAppealConfig && !client.tickets) moderationLogger.warn("Ban appeals are off: they need DATABASE_URL.");
  client.banAppeals = banAppealConfig && client.tickets
    ? new BanAppealService(banAppealConfig, new BanAppealRepository(client.tickets.pool), async (guildId, userId) => {
      if (!client.warnings) return null;
      const history = await client.warnings.history(guildId, userId, 3);
      return { activePoints: history.activePoints, totalCount: history.totalCount, recent: history.warnings.filter((warning) => !warning.removedAt).map((warning) => ({ points: warning.points, reason: warning.reason, createdAt: warning.createdAt })) };
    }, { info: (message) => moderationLogger.info(message), warn: (message, error) => moderationLogger.warn(message, error) })
    : undefined;
  // New account review (#80): holds live in PostgreSQL so held members stay held, and unverified, across restarts.
  const newAccountConfig = loadNewAccountReviewConfig();
  if (newAccountConfig && !client.tickets) moderationLogger.warn("New account review is off: it needs DATABASE_URL so holds survive a restart.");
  client.newAccountReview = newAccountConfig && client.tickets
    ? new NewAccountReviewService(newAccountConfig, new NewAccountReviewRepository(client.tickets.pool), { info: (message) => moderationLogger.info(message), warn: (message, error) => moderationLogger.warn(message, error) })
    : undefined;
  // Guild roles (#70): one role per in-game guild for linked members; off unless GUILD_ROLES is on or remove.
  const guildRolesConfig = loadGuildRolesConfig();
  const rolesLogger = createLogger("ROLES", config.logLevel);
  client.guildRoles = client.tickets && guildRolesConfig.mode !== "off"
    ? new GuildRoleService(client, guildRolesConfig, {
      console: client.duneApi,
      adapter: client.discordAdapter,
      storage: new GuildRoleRepository(client.tickets.pool),
      log: { info: (message) => rolesLogger.info(message), warn: (message, error) => rolesLogger.warn(message, error) },
    })
    : undefined;
  const rosterChannelId = process.env.GUILD_ROSTER_CHANNEL_ID?.trim();
  client.guildRosterPosts = rosterChannelId && /^\d{17,20}$/.test(rosterChannelId)
    ? new GuildRosterPosts(client.duneApi, discordRosterChannel(client, rosterChannelId), (message, error) => rolesLogger.warn(message, error))
    : undefined;
  // Guild chat channels (#81): one private channel per guild role, relayed both ways with the guild's game chat.
  const guildChatConfig = loadGuildChatChannelsConfig();
  if (guildChatConfig.mode === "on" && !client.chatBridge) rolesLogger.warn("GUILD_CHAT_CHANNELS is on, but the game chat bridge is off, so guild chat channels are off.");
  const guildChatRun = guildChatConfig.mode === "remove" || (guildChatConfig.mode === "on" && client.chatBridge);
  client.guildChatChannels = client.tickets && guildChatRun
    ? new GuildChatChannelService(client, guildChatConfig, {
      storage: new GuildChatChannelRepository(client.tickets.pool),
      roles: new GuildRoleRepository(client.tickets.pool),
      log: { info: (message) => rolesLogger.info(message), warn: (message) => rolesLogger.warn(message) },
      onChange: () => void client.chatBridge?.refreshGuilds(),
    })
    : undefined;
  if (client.guildChatChannels && guildChatConfig.mode === "on") client.chatBridge?.attachGuildChannels(client.guildChatChannels);
  // Faction roles (#71): Atreides or Harkonnen from faction reputation, like the faction bar; off unless FACTION_ROLES is set.
  const factionRolesConfig = loadFactionRolesConfig();
  client.factionRoles = client.tickets && factionRolesConfig.mode !== "off"
    ? new FactionRoleService(client, factionRolesConfig, {
      console: client.duneApi,
      adapter: client.discordAdapter,
      storage: new FactionRoleRepository(client.tickets.pool),
      log: { info: (message) => rolesLogger.info(message), warn: (message, error) => rolesLogger.warn(message, error) },
    })
    : undefined;
  // Welcome DMs (#101): quick-start buttons for new members, in their language; opt-out kept per account in PostgreSQL.
  const welcomeLogger = createLogger("COMMUNITY", config.logLevel);
  client.welcomeDms = client.tickets && welcomeDmEnabled()
    ? new WelcomeDmService({
      storage: new WelcomeDmRepository(client.tickets.pool),
      links: (guildId) => resolveWelcomeLinks(guildId, async () => (await client.guideForums?.postThreadId("how-to", "start-here")) ?? null),
      send: async (userId, payload) => {
        const user = await client.users.fetch(userId);
        await withDeadline(sendMemberDm(client, user, payload), 5_000);
      },
      log: { info: (message) => welcomeLogger.info(message), warn: (message, error) => welcomeLogger.warn(message, error) },
    })
    : undefined;
  // Player reports ride on tickets; reviewed verdicts go to the dashboard's audit log when it is configured.
  client.playerReports = client.tickets
    ? new PlayerReportService(new PlayerReportRepository(client.tickets.pool), config.dashboardUrl && config.dashboardApiToken ? new DashboardPlayerReportsClient(config.dashboardUrl, config.dashboardApiToken) : null, {
      warn: (message) => moderationLogger.warn(message),
      info: (message) => moderationLogger.info(message),
    })
    : undefined;
  // Discord reminders from the dashboard (#29): guild operations, polls and community events.
  client.dashboardReminders = client.tickets && config.dashboardUrl && config.dashboardApiToken
    ? new DashboardReminderService(client, new DashboardReminderClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), {
      warn: (message) => reminderLogger.warn(message),
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // Ko-fi thank-you posts: the dashboard receives Ko-fi's webhook, the bot thanks each payment once.
  const donationLogger = createLogger("DONATIONS", config.logLevel);
  client.donationThanks = client.tickets && config.donationThanks && config.dashboardUrl && config.dashboardApiToken
    ? new DonationThanksService(client, new DashboardDonationsClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), config.donationThanks, {
      warn: (message) => donationLogger.warn(message),
      error: (message, error) => donationLogger.error(message, error),
    })
    : undefined;
  // Public "bounty claimed" posts (#73): the dashboard pays bounties, the bot posts each payout once.
  const bountyClaimLogger = createLogger("PLAYERS", config.logLevel);
  client.bountyClaimPosts = client.tickets && config.bountyClaims && config.dashboardUrl && config.dashboardApiToken
    ? new BountyClaimPostService(client, new DashboardBountyClaimsClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), config.bountyClaims, {
      warn: (message) => bountyClaimLogger.warn(message),
      error: (message, error) => bountyClaimLogger.error(message, error),
    })
    : undefined;
  // Buys player Processed Ice listings on the in-game exchange, only when a price and the game database are set.
  const iceLogger = createLogger("MARKET", config.logLevel);
  client.iceBuyback = config.iceBuyback
    ? new IceBuybackService(client, new IceBuybackRepository(config.iceBuyback.databaseUrl, (error) => iceLogger.error("Game database connection failed.", error)), config.iceBuyback, {
      info: (message) => iceLogger.info(message),
      error: (message, error) => iceLogger.error(message, error),
    })
    : undefined;
  // Daily market report (#124): the dashboard works out the moves, the bot posts them once a day.
  client.marketReportPosts = client.tickets && config.marketReport && config.dashboardUrl && config.dashboardApiToken
    ? new MarketReportPostService(client, new DashboardMarketReportClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), config.marketReport, {
      warn: (message) => bountyClaimLogger.warn(message),
      error: (message, error) => bountyClaimLogger.error(message, error),
    })
    : undefined;
  client.guildWarsReportPosts = client.tickets && config.guildWarsReport && config.dashboardUrl && config.dashboardApiToken
    ? new GuildWarsReportPostService(client, new DashboardGuildWarsReportClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), config.guildWarsReport, {
      warn: (message) => bountyClaimLogger.warn(message),
      error: (message, error) => bountyClaimLogger.error(message, error),
    })
    : undefined;
  // The live bounty board, only when a channel is set and the dashboard is connected.
  client.bountyBoard = config.bountyBoard && client.dashboardBounties
    ? new BountyBoardPanelService(client, client.dashboardBounties, config.bountyBoard, {
      warn: (message) => reminderLogger.warn(message),
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // PvP kill feed (#176), only when a channel is set.
  const pvpFeedChannelId = process.env.PVP_FEED_CHANNEL_ID?.trim();
  client.pvpKillFeed = client.tickets && /^\d{17,20}$/.test(pvpFeedChannelId ?? "")
    ? new PvpKillFeedService(client, client.duneApi, new DashboardNoticeRepository(client.tickets.pool), pvpFeedChannelId!, {
      warn: (message) => reminderLogger.warn(message),
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // Twitch announcements (#193), only when a channel, the channel list and both credentials are set.
  const twitch = loadTwitchConfig(process.env);
  client.twitchAnnouncer = client.tickets && twitch
    ? new TwitchAnnouncerService(client, new TwitchClient(twitch.clientId, twitch.clientSecret), new DashboardNoticeRepository(client.tickets.pool), twitch, {
      warn: (message) => reminderLogger.warn(message),
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // Link reminders (#228) message members, so they are off unless switched on.
  client.linkReminder = client.tickets && client.discordAdapter && process.env.LINK_REMINDER?.trim().toLowerCase() === "true"
    ? new LinkReminderService(client, client.discordAdapter, new DashboardNoticeRepository(client.tickets.pool), {
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // New Year countdown (#240), only when a channel is set.
  const newYearChannelId = process.env.NEW_YEAR_CHANNEL_ID?.trim();
  client.newYearCountdown = client.tickets && /^\d{17,20}$/.test(newYearChannelId ?? "")
    ? new NewYearCountdownService(client, new DashboardNoticeRepository(client.tickets.pool), newYearChannelId!, {
      warn: (message) => reminderLogger.warn(message),
      error: (message, error) => reminderLogger.error(message, error),
    })
    : undefined;
  // Weekly AutoMod summary for staff (#199), only when a channel is set.
  const autoModSummaryChannelId = process.env.AUTOMOD_SUMMARY_CHANNEL_ID?.trim();
  client.autoModSummary = client.tickets && /^\d{17,20}$/.test(autoModSummaryChannelId ?? "")
    ? new AutoModSummaryService(client, new DashboardNoticeRepository(client.tickets.pool), autoModSummaryChannelId!, {
      warn: (message) => moderationLogger.warn(message),
      error: (message, error) => moderationLogger.error(message, error),
    })
    : undefined;
  // Weekly hall of fame post (#181), only when a channel is set.
  const hallOfFameChannelId = process.env.HALL_OF_FAME_CHANNEL_ID?.trim();
  client.hallOfFamePosts = client.tickets && client.dashboardHallOfFame && /^\d{17,20}$/.test(hallOfFameChannelId ?? "")
    ? new HallOfFamePostService(client, client.dashboardHallOfFame, new DashboardNoticeRepository(client.tickets.pool), hallOfFameChannelId!, {
      warn: (message) => bountyClaimLogger.warn(message),
      error: (message, error) => bountyClaimLogger.error(message, error),
    })
    : undefined;
  // Official game news from Steam (b236), only when a channel is set.
  const gameNewsChannelId = process.env.GAME_NEWS_CHANNEL_ID?.trim();
  client.gameNews = client.tickets && /^\d{17,20}$/.test(gameNewsChannelId ?? "")
    ? new GameNewsService(client, new DashboardNoticeRepository(client.tickets.pool), gameNewsChannelId!, {
      warn: (message) => moderationLogger.warn(message),
      error: (message, error) => moderationLogger.error(message, error),
    })
    : undefined;
  // Ko-fi supporter role (#155): the same feed, one grant per public payment that names a Discord account.
  client.supporterRole = client.tickets && config.supporterRole && config.dashboardUrl && config.dashboardApiToken
    ? new SupporterRoleService(client, new DashboardDonationsClient(config.dashboardUrl, config.dashboardApiToken), new DashboardNoticeRepository(client.tickets.pool), new SupporterRoleOptOutRepository(client.tickets.pool), config.supporterRole, {
      warn: (message) => donationLogger.warn(message),
      error: (message, error) => donationLogger.error(message, error),
    })
    : undefined;
  const levelingLogger = createLogger("LEVELING", config.logLevel);
  client.leveling = config.levelingEnabled && client.tickets ? new LevelingService(client, new LevelRepository(client.tickets.backgroundPool), config.levelRoles, (message, error) => levelingLogger.error(message, error), config.dashboardUrl && config.dashboardApiToken ? new DashboardAchievementsClient(config.dashboardUrl, config.dashboardApiToken) : undefined, client.tickets && config.allowedGuildIds?.[0] ? new CommunityXpService(
    client,
    new CommunityXpRepository(client.tickets.backgroundPool),
    config.dashboardUrl && config.dashboardApiToken ? new DashboardCommunityXpClient(config.dashboardUrl, config.dashboardApiToken) : undefined,
    {
      guildId: config.allowedGuildIds[0],
      announcementChannelId: config.levelRoles.announcementChannelId,
      reservedRoleIds: LEVEL_ROLE_TIERS.map((tier) => config.levelRoles[tier.configKey]).filter((id): id is string => Boolean(id)),
    },
    (message, error) => levelingLogger.error(message, error),
  ) : undefined) : undefined;
  client.staffApplications = config.staffApplications && client.tickets ? new StaffApplicationService(client, new StaffApplicationRepository(client.tickets.pool), config.staffApplications) : undefined;
  const suggestionLogger = createLogger("SUGGESTIONS", config.logLevel);
  const suggestionLog = {
    info: (message: string) => suggestionLogger.info(message),
    warn: (message: string) => suggestionLogger.warn(message),
    error: (message: string, error?: unknown) => suggestionLogger.error(message, error),
  };
  const suggestionStorage = client.tickets ? new SuggestionRepository(client.tickets.pool) : undefined;
  client.suggestions = config.suggestions && suggestionStorage ? new SuggestionService(client, config.suggestions, suggestionStorage, suggestionLog) : undefined;
  if (client.suggestions && suggestionStorage && config.suggestions?.autopilot && config.suggestions.githubRepos.length) {
    client.suggestions.attach(new SuggestionAutopilot(client.suggestions, new GitHubActivityClient(config.suggestionsGitHubToken), suggestionStorage, {
      repos: config.suggestions.githubRepos,
      intervalMs: config.suggestions.githubIntervalMinutes * 60_000,
      threshold: config.suggestions.autopilotThreshold,
    }, suggestionLog));
  }
  const chatbotLogger = createLogger("CHATBOT", config.logLevel);
  const chatbotUserAgent = `ArrakisControlBot/${getBotVersion()} (Discord community bot)`;
  if (config.chatbot?.aiWarning) chatbotLogger.warn(config.chatbot.aiWarning);
  const chatbotModel = config.chatbot?.ai ? new LocalLanguageModel(config.chatbot.ai, {
    info: (message: string) => chatbotLogger.info(message),
    warn: (message: string) => chatbotLogger.warn(message),
  }) : undefined;
  client.chatbot = config.chatbot ? new ChatbotService(client, config.chatbot, client.tickets ? new ChatbotRepository(client.tickets.pool) : undefined, {
    info: (message: string) => chatbotLogger.info(message),
    warn: (message: string) => chatbotLogger.warn(message),
    error: (message: string, error?: unknown) => chatbotLogger.error(message, error),
  }, Date.now, config.chatbot.web ? new WebLookupClient({
    wikiUrl: config.chatbot.webWikiUrl,
    gameWikiUrl: config.chatbot.webGameWikiUrl,
    perMinute: config.chatbot.webPerMinute,
    userAgent: chatbotUserAgent,
  }) : undefined, config.chatbot.web ? new WebDataClient({ perMinute: config.chatbot.webPerMinute, userAgent: chatbotUserAgent }) : undefined, chatbotModel) : undefined;
  // The chatbot's patch note answers (#201) read Funcom's own site, as the patch note posts do.
  if (client.chatbot) client.chatbot.patchNotesSource = new FuncomPatchNotesClient(chatbotUserAgent);
  // Release notes the dashboard hasn't translated yet are translated by the same model, when it is on.
  client.releaseTranslator = client.chatbot && chatbotModel ? new AiReleaseTranslator(chatbotModel) : undefined;
  // Members' messages (right-click → Apps → Translate) go through the same model.
  client.messageTranslator = client.chatbot && chatbotModel ? new AiMessageTranslator(chatbotModel) : undefined;
  const guideLogger = createLogger("GUIDES", config.logLevel);
  if (config.guides && !client.tickets) guideLogger.warn("Guide forums are set, but they need DATABASE_URL to remember their posts, so they are off.");
  if (config.guides && client.tickets) {
    const guideStorage = new GuidePostRepository(client.tickets.pool);
    const guideLog = {
      info: (message: string) => guideLogger.info(message),
      warn: (message: string) => guideLogger.warn(message),
      error: (message: string, error?: unknown) => guideLogger.error(message, error),
    };
    client.guideForums = new GuideForumService(client, config.guides, guideStorage, guideLog);
    // The scout writes full guides with the chatbot's AI model when CHATBOT_AI is on.
    if (config.guides.scout) client.guideForums.attach(new GuideScout(config.guides.scout, guideStorage, client.guideForums, guideLog, chatbotUserAgent, client.chatbot ? chatbotModel : undefined));
  }
  // Daily game tip (#110): one tip a day from the written game guides, never repeated within 60 days. Needs
  // DATABASE_URL (history and the once-a-day claim) and DAILY_TIP_CHANNEL_ID.
  const dailyTipConfig = loadDailyTipConfig();
  const dailyTipLogger = createLogger("DAILY TIP", config.logLevel);
  if (dailyTipConfig && !client.tickets) dailyTipLogger.warn("DAILY_TIP_CHANNEL_ID is set, but the daily tip needs DATABASE_URL to remember which tips it posted, so it is off.");
  client.dailyTips = dailyTipConfig && client.tickets
    ? new DailyTipService(dailyTipConfig, new DailyTipRepository(client.tickets.pool), {
      tips: async () => {
        const links = config.guides?.links ?? { dashboardUrl: config.dashboardUrl, channels: {} };
        const guides = (await Promise.all(TIP_TOPICS.map((topic) => loadGuides(topic)))).flat();
        return extractTips(guides.map((guide) => fillGuideLinks(guide, links)));
      },
      guildOf: async (channelId) => {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        const guild = channel && "guild" in channel ? channel.guild : null;
        return channel?.isSendable() && guild && client.allowedGuildIds.includes(guild.id) ? guild.id : null;
      },
      guideUrl: async (tip, guildId) => {
        const threadId = await client.guideForums?.postThreadId(tip.topic, tip.slug).catch(() => null);
        return threadId ? `https://discord.com/channels/${guildId}/${threadId}` : null;
      },
      language: () => (translationsEnabled() ? resolveLanguage(null, serverLocale(client)) : "en"),
      post: async (channelId, content) => {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new Error(`Channel ${channelId} is not one the bot can post in.`);
        await channel.send({ content, allowedMentions: { parse: [] } });
      },
    }, { info: (message) => dailyTipLogger.info(message), warn: (message, error) => dailyTipLogger.warn(message, error) })
    : undefined;
  if (client.chatBridge && client.tickets) {
    const relayLogger = createLogger("CHAT BRIDGE", config.logLevel);
    client.chatRelaySettings = new ChatRelaySettings(new ChatRelaySettingsRepository(client.tickets.pool), { warn: (message, error) => relayLogger.warn(message, error) });
    client.chatBridge.attachRelaySettings(client.chatRelaySettings);
    // Staff broadcasts to game chat (#139) are logged here before they are sent, so they need the bridge and PostgreSQL.
    client.gameBroadcasts = new GameBroadcastRepository(client.tickets.pool);
  }
  const checkInChannelId = loadCheckInChannel();
  const checkInLogger = createLogger("EVENT CHECK-IN", config.logLevel);
  if (checkInChannelId && !client.tickets) checkInLogger.warn("EVENT_CHECK_IN_CHANNEL_ID is set, but event check-in needs DATABASE_URL to post each event once, so it is off.");
  if (checkInChannelId && !client.dashboardEvents) checkInLogger.warn("EVENT_CHECK_IN_CHANNEL_ID is set, but event check-in needs DASHBOARD_URL and DASHBOARD_API_TOKEN, so it is off.");
  const dashboardEvents = client.dashboardEvents;
  client.eventCheckIns = checkInChannelId && client.tickets && dashboardEvents
    ? new EventCheckInService(checkInChannelId, new EventCheckInRepository(client.tickets.pool), {
      open: () => dashboardEvents.openCheckIns(),
      usable: async (channelId) => {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        const guild = channel && "guild" in channel ? channel.guild : null;
        return Boolean(channel?.isSendable() && guild && client.allowedGuildIds.includes(guild.id));
      },
      post: async (channelId, message) => {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new Error(`Channel ${channelId} is not one the bot can post in.`);
        return (await channel.send(message)).id;
      },
      edit: async (channelId, messageId, message) => {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isTextBased()) throw new Error(`Channel ${channelId} is not a text channel.`);
        await (await channel.messages.fetch(messageId)).edit(message);
      },
      translate: (text) => (translationsEnabled() ? translateText(resolveLanguage(null, serverLocale(client)), text) : text),
    }, { info: (message) => checkInLogger.info(message), warn: (message, error) => checkInLogger.warn(message, error) })
    : undefined;
  // Event results posts (#135): on by default once the dashboard and PostgreSQL are set up; EVENT_RESULTS_CHANNEL_ID=off
  // turns them off, a channel ID moves them out of the dashboard's event channel.
  const resultsChannel = loadResultsChannel();
  const resultsLogger = createLogger("EVENT RESULTS", config.logLevel);
  if (resultsChannel.mode === "channel" && (!client.tickets || !dashboardEvents)) resultsLogger.warn("EVENT_RESULTS_CHANNEL_ID is set, but event results posts need DATABASE_URL, DASHBOARD_URL and DASHBOARD_API_TOKEN, so they are off.");
  client.eventResults = resultsChannel.mode !== "off" && client.tickets && dashboardEvents
    ? new EventResultsService(resultsChannel.mode === "channel" ? resultsChannel.channelId : null, new EventResultsRepository(client.tickets.pool), {
      results: () => dashboardEvents.eventResults(),
      usable: async (channelId) => {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        const guild = channel && "guild" in channel ? channel.guild : null;
        return Boolean(channel?.isSendable() && guild && client.allowedGuildIds.includes(guild.id));
      },
      post: async (channelId, message) => {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isSendable()) throw new Error(`Channel ${channelId} is not one the bot can post in.`);
        return (await channel.send(message)).id;
      },
      edit: async (channelId, messageId, message) => {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isTextBased()) throw new Error(`Channel ${channelId} is not a text channel.`);
        await (await channel.messages.fetch(messageId)).edit(message);
      },
      language: () => (translationsEnabled() ? resolveLanguage(null, serverLocale(client)) : "en"),
      translate: (text) => (translationsEnabled() ? translateText(resolveLanguage(null, serverLocale(client)), text) : text),
    }, { info: (message) => resultsLogger.info(message), warn: (message, error) => resultsLogger.warn(message, error) })
    : undefined;
  const patchNotesLogger = createLogger("PATCH NOTES", config.logLevel);
  if (config.patchNotes && !client.tickets) patchNotesLogger.warn("DUNE_UPDATES_CHANNEL_ID is set, but the patch notes need DATABASE_URL to remember what they posted, so they are off.");
  if (config.patchNotes && client.tickets) {
    client.patchNotes = new PatchNotesService(client, config.patchNotes, new PatchNotesRepository(client.tickets.pool), new FuncomPatchNotesClient(chatbotUserAgent), {
      info: (message: string) => patchNotesLogger.info(message),
      warn: (message: string) => patchNotesLogger.warn(message),
      error: (message: string, error?: unknown) => patchNotesLogger.error(message, error),
    });
  }
  const ticketAssistantLogger = createLogger("TICKETS", config.logLevel);
  if (config.ticketAssistant && !client.tickets) ticketAssistantLogger.warn("TICKET_ASSISTANT is on, but tickets need DATABASE_URL, so the ticket helper is off.");
  // The ticket helper borrows the chatbot's knowledge, web lookups and AI model; with the chatbot off it hands every ticket to staff.
  client.ticketAssistant = config.ticketAssistant && client.tickets ? new TicketAssistantService(config.ticketAssistant, client.tickets, () => client.chatbot?.ticketAdvisor(), {
    info: (message: string) => ticketAssistantLogger.info(message),
    warn: (message: string) => ticketAssistantLogger.warn(message),
  }) : undefined;
  // Ticket category staff roles and answer timers (#77). Timers need the tickets table, so PostgreSQL.
  client.ticketRouting = config.ticketRouting;
  client.ticketWaits = config.ticketRouting && client.tickets
    ? new TicketWaitService(config.ticketRouting, new TicketWaitRepository(client.tickets.pool), discordTicketWaitPoster(client), {
      info: (message: string) => ticketAssistantLogger.info(message),
      warn: (message: string) => ticketAssistantLogger.warn(message),
    })
    : undefined;
  // Closed ticket transcripts go to the dashboard (#78), and the archive post links there instead of attaching them.
  client.ticketDesk = client.tickets && config.dashboardUrl && config.dashboardApiToken && config.allowedGuildIds?.[0] && process.env.TICKET_DESK?.trim().toLowerCase() !== "false"
    ? new TicketDeskService(client, new DashboardTicketDeskClient(config.dashboardUrl, config.dashboardApiToken), config.allowedGuildIds[0], {
      info: (message: string) => ticketAssistantLogger.info(message),
      warn: (message: string) => ticketAssistantLogger.warn(message),
    })
    : undefined;
  client.ticketTranscripts = client.tickets && config.dashboardUrl && config.dashboardApiToken
    ? new TicketTranscriptUploader(new DashboardTicketTranscriptsClient(config.dashboardUrl, config.dashboardApiToken), { warn: (message: string) => ticketAssistantLogger.warn(message) })
    : undefined;
  if (config.music && !client.tickets) throw new Error("DATABASE_URL is required to persist music playback.");
  client.music =
    config.music && client.tickets
      ? new MusicService(client, config.music, new MusicRepository(client.tickets.pool), new MusicVoiceMute(client, config.music.guildId, config.music.voiceChannelId, new MusicMuteRepository(client.tickets.pool)))
      : undefined;
  // Saved playlists (#75) share the music database; they exist only where music does.
  client.musicPlaylists = client.music && client.tickets ? new MusicPlaylistRepository(client.tickets.pool, PLAYLIST_RULES) : undefined;
  // Friend online alerts (#67) keep their follows in the shared PostgreSQL pool; without a database the command says so.
  client.friends = client.tickets ? new FriendRepository(client.tickets.pool) : undefined;
  client.gifts = client.tickets ? new GiftExchangeRepository(client.tickets.pool) : undefined;
  // Server busy and quiet alerts (#137) keep each member's numbers and last alert in PostgreSQL.
  client.crowdAlerts = client.tickets ? new CrowdAlertRepository(client.tickets.pool) : undefined;
  // Daily cleanup of old data (#144). The settings are read here so a malformed keep period stops the start instead
  // of deleting on the wrong schedule; the deletes run on the background pool, away from interactive queries.
  client.dataCleanup = client.tickets && loadDataCleanupConfig() ? new DataCleanupRepository(client.tickets.backgroundPool) : undefined;
  // Personal storm reminder DMs (#58) keep the chosen times and sent reminders in the shared pool.
  client.stormReminders = client.tickets ? new StormReminderRepository(client.tickets.pool) : undefined;
  client.versionAnnouncementIntervalMinutes = config.versionAnnouncementIntervalMinutes;
  client.interactionRateLimiter = new RateLimiter({
    durationMs: config.interactionCooldownMs,
    store: new InMemoryRateLimitStore({ maxEntries: config.rateLimitMaxEntries }),
  });
  // Crash reports for staff (#143). Read here so a malformed channel id stops the start; each shard reports its own
  // errors and groups repeats in memory (see the module comment).
  const crashLogger = createLogger("INTERACTIONS", config.logLevel);
  client.crashReports = createCrashReporter(client, loadCrashReportConfig()?.channelId, {
    debug: (message, error) => crashLogger.debug(message, error),
    warn: (message) => crashLogger.warn(message),
  });
  client.auditLogger = new DiscordAuditLogger(client, config.duneDiscordAuditChannelId ?? undefined, config.duneDiscordActivityLogChannelId ?? undefined, config.logChannels);
  client.messageArchive = client.tickets ? new MessageArchiveService(new MessageArchiveRepository(client.tickets.backgroundPool), client.auditLogger) : undefined;
  // Staff search over the same archive (#106): read-only, on the background pool like the archive's writes.
  client.messageLog = client.tickets ? new MessageLogRepository(client.tickets.backgroundPool) : undefined;
}

export { createBotApplication };
