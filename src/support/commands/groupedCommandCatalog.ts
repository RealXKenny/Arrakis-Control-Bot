import { groupedAction as administrationOperationsReload } from "../../command-actions/administration/operations/reload.js";
import { groupedAction as administrationOperationsRestoreMemberPosts } from "../../command-actions/administration/operations/restore-member-posts.js";
import { groupedAction as generalInformationInfo } from "../../command-actions/general/information/info.js";
import { groupedAction as generalInformationPing } from "../../command-actions/general/information/ping.js";
import { groupedAction as generalInformationUserinfo } from "../../command-actions/general/information/userinfo.js";
import { groupedAction as moderationMembersBan } from "../../command-actions/moderation/members/ban.js";
import { groupedAction as moderationMembersKick } from "../../command-actions/moderation/members/kick.js";
import { groupedAction as moderationMembersUnban } from "../../command-actions/moderation/members/unban.js";
import { groupedAction as moderationMembersTimeout } from "../../command-actions/moderation/members/timeout.js";
import { groupedAction as moderationAutomodAutomod } from "../../command-actions/moderation/automod/automod.js";
import { groupedAction as moderationRaidRaid } from "../../command-actions/moderation/raid/raid.js";
import { groupedAction as moderationSlowmodeSchedule } from "../../command-actions/moderation/slowmode/slowmodeSchedule.js";
import { groupedAction as moderationAllowedLinks } from "../../command-actions/moderation/links/allowedLinks.js";
import { groupedAction as moderationMessageLog } from "../../command-actions/moderation/message-log/messageLogSearch.js";
import { groupedAction as moderationWarningsUnwarn } from "../../command-actions/moderation/warnings/unwarn.js";
import { groupedAction as moderationWarningsWarn } from "../../command-actions/moderation/warnings/warn.js";
import { groupedAction as moderationWarningsWarnings } from "../../command-actions/moderation/warnings/warnings.js";
import { groupedAction as moderationCasesCase } from "../../command-actions/moderation/cases/case.js";
import { groupedAction as moderationCasesCases } from "../../command-actions/moderation/cases/cases.js";
import { groupedAction as moderationCasesEvidence } from "../../command-actions/moderation/cases/evidence.js";
import { groupedAction as moderationCasesReport } from "../../command-actions/moderation/cases/report.js";
import { groupedAction as moderationMessagesPurge } from "../../command-actions/moderation/messages/purge.js";
import { groupedAction as playersActionsBanPlayer } from "../../command-actions/players/actions/ban-player.js";
import { groupedAction as playersActionsKickPlayer } from "../../command-actions/players/actions/kick-player.js";
import { groupedAction as playersActionsPlayerBanStatus } from "../../command-actions/players/actions/player-ban-status.js";
import { groupedAction as playersActionsRepairLoginQueue } from "../../command-actions/players/actions/repair-login-queue.js";
import { groupedAction as playersActionsSpawnPlayerVehicle } from "../../command-actions/players/actions/spawn-player-vehicle.js";
import { groupedAction as playersActionsTeleportPlayer } from "../../command-actions/players/actions/teleport-player.js";
import { groupedAction as playersActionsUnbanPlayer } from "../../command-actions/players/actions/unban-player.js";
import { groupedAction as playersBulkKickAllOnline } from "../../command-actions/players/bulk/kick-all-online.js";
import { groupedAction as playersDirectoryPlayers } from "../../command-actions/players/directory/players.js";
import { groupedAction as playersDirectoryProfile } from "../../command-actions/players/directory/profile.js";
import { groupedAction as playersEquipmentAugmentPlayerItem } from "../../command-actions/players/equipment/augment-player-item.js";
import { groupedAction as playersEquipmentRefuelPlayerVehicle } from "../../command-actions/players/equipment/refuel-player-vehicle.js";
import { groupedAction as playersEquipmentRepairPlayerGear } from "../../command-actions/players/equipment/repair-player-gear.js";
import { groupedAction as playersEquipmentRepairVehicleDecay } from "../../command-actions/players/equipment/repair-vehicle-decay.js";
import { groupedAction as playersInventoryDeleteInventoryItem } from "../../command-actions/players/inventory/delete-inventory-item.js";
import { groupedAction as playersInventoryModifyInventoryItem } from "../../command-actions/players/inventory/modify-inventory-item.js";
import { groupedAction as playersItemsAddPlayerXp } from "../../command-actions/players/items/add-player-xp.js";
import { groupedAction as playersItemsGiveItemId } from "../../command-actions/players/items/give-item-id.js";
import { groupedAction as playersItemsGiveItem } from "../../command-actions/players/items/give-item.js";
import { groupedAction as playersItemsGiveItems } from "../../command-actions/players/items/give-items.js";
import { groupedAction as playersItemsRefillPlayerWater } from "../../command-actions/players/items/refill-player-water.js";
import { groupedAction as playersItemsSetSkillModule } from "../../command-actions/players/items/set-skill-module.js";
import { groupedAction as playersItemsSetSkillPoints } from "../../command-actions/players/items/set-skill-points.js";
import { groupedAction as playersProgressionAddFactionReputation } from "../../command-actions/players/progression/add-faction-reputation.js";
import { groupedAction as playersProgressionAddPlayerCurrency } from "../../command-actions/players/progression/add-player-currency.js";
import { groupedAction as playersProgressionAddPlayerIntel } from "../../command-actions/players/progression/add-player-intel.js";
import { groupedAction as playersProgressionAddSpecializationXp } from "../../command-actions/players/progression/add-specialization-xp.js";
import { groupedAction as playersProgressionAssignPlayerFaction } from "../../command-actions/players/progression/assign-player-faction.js";
import { groupedAction as playersProgressionCompleteJourneyNode } from "../../command-actions/players/progression/complete-journey-node.js";
import { groupedAction as playersProgressionCompleteTutorial } from "../../command-actions/players/progression/complete-tutorial.js";
import { groupedAction as playersProgressionGrantAllKeystones } from "../../command-actions/players/progression/grant-all-keystones.js";
import { groupedAction as playersProgressionMaxSpecialization } from "../../command-actions/players/progression/max-specialization.js";
import { groupedAction as playersProgressionResetAllKeystones } from "../../command-actions/players/progression/reset-all-keystones.js";
import { groupedAction as playersProgressionResetJourneyNode } from "../../command-actions/players/progression/reset-journey-node.js";
import { groupedAction as playersProgressionResetSpecialization } from "../../command-actions/players/progression/reset-specialization.js";
import { groupedAction as playersProgressionResetTutorial } from "../../command-actions/players/progression/reset-tutorial.js";
import { groupedAction as playersProgressionUnlockCraftingRecipe } from "../../command-actions/players/progression/unlock-crafting-recipe.js";
import { groupedAction as playersProgressionUnlockPlayerResearch } from "../../command-actions/players/progression/unlock-player-research.js";
import { groupedAction as playersResetCleanPlayerInventory } from "../../command-actions/players/reset/clean-player-inventory.js";
import { groupedAction as playersResetResetPlayerProgression } from "../../command-actions/players/reset/reset-player-progression.js";
import { groupedAction as serverBackupsBackups } from "../../command-actions/server/backups/backups.js";
import { groupedAction as serverBackupsConfigureAutoBackup } from "../../command-actions/server/backups/configure-auto-backup.js";
import { groupedAction as serverBackupsCreateBackup } from "../../command-actions/server/backups/create-backup.js";
import { groupedAction as serverBackupsDeleteAllBackups } from "../../command-actions/server/backups/delete-all-backups.js";
import { groupedAction as serverBackupsDeleteBackup } from "../../command-actions/server/backups/delete-backup.js";
import { groupedAction as serverBackupsDownloadBackup } from "../../command-actions/server/backups/download-backup.js";
import { groupedAction as serverBackupsImportBackup } from "../../command-actions/server/backups/import-backup.js";
import { groupedAction as serverBackupsRestoreBackup } from "../../command-actions/server/backups/restore-backup.js";
import { groupedAction as serverBackupsRestoreSystemBackup } from "../../command-actions/server/backups/restore-system-backup.js";
import { groupedAction as serverEventsEventAttendance } from "../../command-actions/server/events/event-attendance.js";
import { groupedAction as serverCommunityLfgTemplates } from "../../command-actions/server/community/lfg-templates.js";
import { groupedAction as serverChatRelay } from "../../command-actions/server/chat/chat-relay.js";
import { groupedAction as serverChatBroadcast } from "../../command-actions/server/chat/broadcast.js";
import { groupedAction as serverLifecycleRestartServer } from "../../command-actions/server/lifecycle/restart-server.js";
import { groupedAction as serverLifecycleStartServer } from "../../command-actions/server/lifecycle/start-server.js";
import { groupedAction as serverLifecycleStopServer } from "../../command-actions/server/lifecycle/stop-server.js";
import { groupedAction as serverMaintenanceCleanupBuildCache } from "../../command-actions/server/maintenance/cleanup-build-cache.js";
import { groupedAction as serverMaintenanceCleanupImages } from "../../command-actions/server/maintenance/cleanup-images.js";
import { groupedAction as serverMaintenanceFixNetwork } from "../../command-actions/server/maintenance/fix-network.js";
import { groupedAction as serverMonitoringServers } from "../../command-actions/server/monitoring/servers.js";
import { groupedAction as serverMonitoringStatus } from "../../command-actions/server/monitoring/status.js";
import { groupedAction as serverMonitoringQueue } from "../../command-actions/server/monitoring/queue.js";
import { groupedAction as serverServicesRestartService } from "../../command-actions/server/services/restart-service.js";
import { groupedAction as serverServicesServices } from "../../command-actions/server/services/services.js";
import { groupedAction as updatesGameApplyGameUpdate } from "../../command-actions/updates/game/apply-game-update.js";
import { groupedAction as updatesGameAutoUpdateStatus } from "../../command-actions/updates/game/auto-update-status.js";
import { groupedAction as updatesGameCheckGameUpdate } from "../../command-actions/updates/game/check-game-update.js";
import { groupedAction as updatesGameConfigureAutoUpdate } from "../../command-actions/updates/game/configure-auto-update.js";
import { groupedAction as updatesRuntimeFixSteamcmd } from "../../command-actions/updates/runtime/fix-steamcmd.js";
import { groupedAction as updatesRuntimeRepairRuntime } from "../../command-actions/updates/runtime/repair-runtime.js";
import { groupedAction as updatesStackApplyStackUpdate } from "../../command-actions/updates/stack/apply-stack-update.js";
import { groupedAction as updatesStackCheckStackUpdate } from "../../command-actions/updates/stack/check-stack-update.js";

export const GROUPED_ACTIONS = [
  { legacy: "reload", group: "bot", subgroup: null, name: "reload", access: "Owner", ...administrationOperationsReload },
  { legacy: "restore-member-posts", group: "bot", subgroup: null, name: "restore-member-posts", access: "Owner", ...administrationOperationsRestoreMemberPosts },
  { legacy: "info", group: "bot", subgroup: null, name: "info", access: "Everyone", ...generalInformationInfo },
  { legacy: "ping", group: "bot", subgroup: null, name: "ping", access: "Everyone", ...generalInformationPing },
  { legacy: "userinfo", group: "bot", subgroup: null, name: "userinfo", access: "Everyone", ...generalInformationUserinfo },
  { legacy: "ban", group: "moderation", subgroup: null, name: "ban", access: "Staff", ...moderationMembersBan },
  { legacy: "unban", group: "moderation", subgroup: null, name: "unban", access: "Staff", ...moderationMembersUnban },
  { legacy: "kick", group: "moderation", subgroup: null, name: "kick", access: "Staff", ...moderationMembersKick },
  { legacy: "timeout", group: "moderation", subgroup: null, name: "timeout", access: "Staff", ...moderationMembersTimeout },
  { legacy: "case", group: "moderation", subgroup: null, name: "case", access: "Staff", ...moderationCasesCase },
  { legacy: "cases", group: "moderation", subgroup: null, name: "cases", access: "Staff", ...moderationCasesCases },
  { legacy: "evidence", group: "moderation", subgroup: null, name: "evidence", access: "Staff", ...moderationCasesEvidence },
  { legacy: "report", group: "moderation", subgroup: null, name: "report", access: "Staff", ...moderationCasesReport },
  { legacy: "purge", group: "moderation", subgroup: null, name: "purge", access: "Staff", ...moderationMessagesPurge },
  { legacy: "warn", group: "moderation", subgroup: null, name: "warn", access: "Staff", ...moderationWarningsWarn },
  { legacy: "warnings", group: "moderation", subgroup: null, name: "warnings", access: "Staff", ...moderationWarningsWarnings },
  { legacy: "unwarn", group: "moderation", subgroup: null, name: "unwarn", access: "Staff", ...moderationWarningsUnwarn },
  { legacy: "automod", group: "moderation", subgroup: null, name: "automod", access: "Staff", ...moderationAutomodAutomod },
  { legacy: "raid", group: "moderation", subgroup: null, name: "raid", access: "Staff", ...moderationRaidRaid },
  { legacy: "slowmode-schedule", group: "moderation", subgroup: null, name: "slowmode-schedule", access: "Staff", ...moderationSlowmodeSchedule },
  { legacy: "allowed-links", group: "moderation", subgroup: null, name: "allowed-links", access: "Staff", ...moderationAllowedLinks },
  { legacy: "message-log", group: "moderation", subgroup: null, name: "message-log", access: "Staff", ...moderationMessageLog },
  { legacy: "ban-player", group: "player", subgroup: "actions", name: "ban", access: "Owner", ...playersActionsBanPlayer },
  { legacy: "kick-player", group: "player", subgroup: "actions", name: "kick", access: "Owner", ...playersActionsKickPlayer },
  { legacy: "player-ban-status", group: "player", subgroup: "actions", name: "ban-status", access: "Owner", ...playersActionsPlayerBanStatus },
  { legacy: "repair-login-queue", group: "player", subgroup: "actions", name: "repair-login-queue", access: "Owner", ...playersActionsRepairLoginQueue },
  { legacy: "spawn-player-vehicle", group: "player", subgroup: "actions", name: "spawn-vehicle", access: "Owner", ...playersActionsSpawnPlayerVehicle },
  { legacy: "teleport-player", group: "player", subgroup: "actions", name: "teleport", access: "Owner", ...playersActionsTeleportPlayer },
  { legacy: "unban-player", group: "player", subgroup: "actions", name: "unban", access: "Owner", ...playersActionsUnbanPlayer },
  { legacy: "kick-all-online", group: "player", subgroup: "bulk", name: "kick-all-online", access: "Owner", ...playersBulkKickAllOnline },
  { legacy: "players", group: "player", subgroup: null, name: "list", access: "Everyone", ...playersDirectoryPlayers },
  { legacy: "profile", group: "player", subgroup: null, name: "profile", access: "Everyone", ...playersDirectoryProfile },
  { legacy: "augment-player-item", group: "player", subgroup: "equipment", name: "augment-item", access: "Owner", ...playersEquipmentAugmentPlayerItem },
  { legacy: "refuel-player-vehicle", group: "player", subgroup: "equipment", name: "refuel-vehicle", access: "Owner", ...playersEquipmentRefuelPlayerVehicle },
  { legacy: "repair-player-gear", group: "player", subgroup: "equipment", name: "repair-gear", access: "Owner", ...playersEquipmentRepairPlayerGear },
  { legacy: "repair-vehicle-decay", group: "player", subgroup: "equipment", name: "repair-vehicle-decay", access: "Owner", ...playersEquipmentRepairVehicleDecay },
  { legacy: "delete-inventory-item", group: "player", subgroup: "inventory", name: "delete-item", access: "Owner", ...playersInventoryDeleteInventoryItem },
  { legacy: "modify-inventory-item", group: "player", subgroup: "inventory", name: "modify-item", access: "Owner", ...playersInventoryModifyInventoryItem },
  { legacy: "add-player-xp", group: "player", subgroup: "items", name: "add-xp", access: "Owner", ...playersItemsAddPlayerXp },
  { legacy: "give-item-id", group: "player", subgroup: "items", name: "give-item-id", access: "Owner", ...playersItemsGiveItemId },
  { legacy: "give-item", group: "player", subgroup: "items", name: "give-item", access: "Owner", ...playersItemsGiveItem },
  { legacy: "give-items", group: "player", subgroup: "items", name: "give-items", access: "Owner", ...playersItemsGiveItems },
  { legacy: "refill-player-water", group: "player", subgroup: "items", name: "refill-water", access: "Owner", ...playersItemsRefillPlayerWater },
  { legacy: "set-skill-module", group: "player", subgroup: "items", name: "set-skill-module", access: "Owner", ...playersItemsSetSkillModule },
  { legacy: "set-skill-points", group: "player", subgroup: "items", name: "set-skill-points", access: "Owner", ...playersItemsSetSkillPoints },
  { legacy: "add-faction-reputation", group: "player", subgroup: "progression", name: "faction-reputation", access: "Owner", ...playersProgressionAddFactionReputation },
  { legacy: "add-player-currency", group: "player", subgroup: "progression", name: "add-currency", access: "Owner", ...playersProgressionAddPlayerCurrency },
  { legacy: "add-player-intel", group: "player", subgroup: "progression", name: "add-intel", access: "Owner", ...playersProgressionAddPlayerIntel },
  { legacy: "add-specialization-xp", group: "player", subgroup: "progression", name: "specialization-add-xp", access: "Owner", ...playersProgressionAddSpecializationXp },
  { legacy: "assign-player-faction", group: "player", subgroup: "progression", name: "assign-faction", access: "Owner", ...playersProgressionAssignPlayerFaction },
  { legacy: "complete-journey-node", group: "player", subgroup: "progression", name: "journey-complete", access: "Owner", ...playersProgressionCompleteJourneyNode },
  { legacy: "complete-tutorial", group: "player", subgroup: "progression", name: "tutorial-complete", access: "Owner", ...playersProgressionCompleteTutorial },
  { legacy: "grant-all-keystones", group: "player", subgroup: "progression", name: "keystones-grant-all", access: "Owner", ...playersProgressionGrantAllKeystones },
  { legacy: "max-specialization", group: "player", subgroup: "progression", name: "specialization-max", access: "Owner", ...playersProgressionMaxSpecialization },
  { legacy: "reset-all-keystones", group: "player", subgroup: "progression", name: "keystones-reset-all", access: "Owner", ...playersProgressionResetAllKeystones },
  { legacy: "reset-journey-node", group: "player", subgroup: "progression", name: "journey-reset", access: "Owner", ...playersProgressionResetJourneyNode },
  { legacy: "reset-specialization", group: "player", subgroup: "progression", name: "specialization-reset", access: "Owner", ...playersProgressionResetSpecialization },
  { legacy: "reset-tutorial", group: "player", subgroup: "progression", name: "tutorial-reset", access: "Owner", ...playersProgressionResetTutorial },
  { legacy: "unlock-crafting-recipe", group: "player", subgroup: "progression", name: "unlock-recipe", access: "Owner", ...playersProgressionUnlockCraftingRecipe },
  { legacy: "unlock-player-research", group: "player", subgroup: "progression", name: "unlock-research", access: "Owner", ...playersProgressionUnlockPlayerResearch },
  { legacy: "clean-player-inventory", group: "player", subgroup: "reset", name: "clean-inventory", access: "Owner", ...playersResetCleanPlayerInventory },
  { legacy: "reset-player-progression", group: "player", subgroup: "reset", name: "reset-progression", access: "Owner", ...playersResetResetPlayerProgression },
  { legacy: "backups", group: "backup", subgroup: null, name: "list", access: "Everyone", ...serverBackupsBackups },
  { legacy: "configure-auto-backup", group: "backup", subgroup: null, name: "configure-auto", access: "Owner", ...serverBackupsConfigureAutoBackup },
  { legacy: "create-backup", group: "backup", subgroup: null, name: "create", access: "Owner", ...serverBackupsCreateBackup },
  { legacy: "delete-all-backups", group: "backup", subgroup: null, name: "delete-all", access: "Owner", ...serverBackupsDeleteAllBackups },
  { legacy: "delete-backup", group: "backup", subgroup: null, name: "delete", access: "Owner", ...serverBackupsDeleteBackup },
  { legacy: "download-backup", group: "backup", subgroup: null, name: "download", access: "Owner", ...serverBackupsDownloadBackup },
  { legacy: "import-backup", group: "backup", subgroup: null, name: "import", access: "Owner", ...serverBackupsImportBackup },
  { legacy: "restore-backup", group: "backup", subgroup: null, name: "restore", access: "Owner", ...serverBackupsRestoreBackup },
  { legacy: "restore-system-backup", group: "backup", subgroup: null, name: "restore-system", access: "Owner", ...serverBackupsRestoreSystemBackup },
  { legacy: "event-attendance", group: "server", subgroup: null, name: "event-attendance", access: "Staff", ...serverEventsEventAttendance },
  { legacy: "lfg-templates", group: "server", subgroup: null, name: "lfg-templates", access: "Staff", ...serverCommunityLfgTemplates },
  { legacy: "chat-relay", group: "server", subgroup: null, name: "chat-relay", access: "Staff", ...serverChatRelay },
  { legacy: "game-broadcast", group: "server", subgroup: null, name: "broadcast", access: "Staff", ...serverChatBroadcast },
  { legacy: "restart-server", group: "server", subgroup: null, name: "restart", access: "Owner", ...serverLifecycleRestartServer },
  { legacy: "start-server", group: "server", subgroup: null, name: "start", access: "Owner", ...serverLifecycleStartServer },
  { legacy: "stop-server", group: "server", subgroup: null, name: "stop", access: "Owner", ...serverLifecycleStopServer },
  { legacy: "cleanup-build-cache", group: "server", subgroup: null, name: "cleanup-build-cache", access: "Owner", ...serverMaintenanceCleanupBuildCache },
  { legacy: "cleanup-images", group: "server", subgroup: null, name: "cleanup-images", access: "Owner", ...serverMaintenanceCleanupImages },
  { legacy: "fix-network", group: "server", subgroup: null, name: "fix-network", access: "Owner", ...serverMaintenanceFixNetwork },
  { legacy: "servers", group: "server", subgroup: null, name: "vps", access: "Everyone", ...serverMonitoringServers },
  { legacy: "status", group: "server", subgroup: null, name: "status", access: "Everyone", ...serverMonitoringStatus },
  { legacy: "server-queue", group: "server", subgroup: null, name: "queue", access: "Everyone", ...serverMonitoringQueue },
  { legacy: "restart-service", group: "server", subgroup: null, name: "restart-service", access: "Owner", ...serverServicesRestartService },
  { legacy: "services", group: "server", subgroup: null, name: "services", access: "Owner", ...serverServicesServices },
  { legacy: "apply-game-update", group: "update", subgroup: "game", name: "apply", access: "Owner", ...updatesGameApplyGameUpdate },
  { legacy: "auto-update-status", group: "update", subgroup: "game", name: "auto-status", access: "Owner", ...updatesGameAutoUpdateStatus },
  { legacy: "check-game-update", group: "update", subgroup: "game", name: "check", access: "Owner", ...updatesGameCheckGameUpdate },
  { legacy: "configure-auto-update", group: "update", subgroup: "game", name: "configure-auto", access: "Owner", ...updatesGameConfigureAutoUpdate },
  { legacy: "fix-steamcmd", group: "update", subgroup: "runtime", name: "fix-steamcmd", access: "Owner", ...updatesRuntimeFixSteamcmd },
  { legacy: "repair-runtime", group: "update", subgroup: "runtime", name: "repair", access: "Owner", ...updatesRuntimeRepairRuntime },
  { legacy: "apply-stack-update", group: "update", subgroup: "stack", name: "apply", access: "Owner", ...updatesStackApplyStackUpdate },
  { legacy: "check-stack-update", group: "update", subgroup: "stack", name: "check", access: "Owner", ...updatesStackCheckStackUpdate },
] as const;
