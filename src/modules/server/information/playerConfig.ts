/**
 * The Game.ini settings Crimson Skies asks players to add, shared by the server info panel and the
 * one-click PowerShell script attached to it, so the two can never drift apart.
 */
const BUILDING_AND_INVENTORY_SECTIONS = [
  "[/Script/DuneSandbox.BuildingSettings]",
  "m_MaxNumLandclaimSegments=9",
  "m_BaseBackupToolTimeRestrictionInSeconds=1800",
  "m_bBuildingRestrictionLimitsEnabled=False",
  "",
  "[/Script/DuneSandbox.InventorySystemSettings]",
  "PlayerInventoryStartingSize=80",
  "PlayerInventoryStartingVolumeCapacity=500.0",
].join("\n");

const LANDSRAAD_SECTION = [
  "[/Script/DuneSandbox.LandsraadSettings]",
  "Data=(m_NumberOfWeeksTermRetention=4,m_NumberOfDecreesToNominate=3,m_NumberOfGuildsInHighscoreList=5,m_TermStartedMessage=(Name=\"LandsraadTermStarted\"),m_VotingStartedMessage=(Name=\"LandsraadVotingStarted\"),m_TaskProgressedMessage=(Name=\"LandsraadProgressNotification\"),m_DecreeActivatedMessage=(Name=\"LandsraadDecreeActivated\"),m_bIsPlayerVotingEnabled=True,m_bIsTerritoryControlEnabled=True,m_BoardLayouts=(/Script/DuneSandbox.BoardLayoutDataAsset'\"/Game/Dune/Systems/Landsraad/BoardLayouts/DefaultLandsraadBoardLayout.DefaultLandsraadBoardLayout\"'),m_LandsraadVotingPeriodDurationInSec=118500,m_VotingPeriodStartBeforeCoriolisCycleInSec=118800,m_LandsraadCycleDurationInSeconds=604800,m_LandsraadSuspendedPeriodDurationInSeconds=300,m_FirstTaskRevealDelayFromCompetitionStartInSeconds=0.000000,m_LandsraadRevealedTaskTimestampMinuteDifference=1,m_LandsraadTaskProgressUpdateFrequency=15.000000,m_LandsraadTaskDailyRevealFrequency=25.000000,m_LandsraadProgressFactionBalanceCurve=/Script/Engine.CurveFloat'\"/Game/Dune/Systems/Landsraad/Curve_LandsraadProgressFactionBalanceCurve.Curve_LandsraadProgressFactionBalanceCurve\"',m_LandsraadContractsPerVotingBlock=3,m_LandsraadContractsRepeatCooldownSeconds=900,m_LandsraadContractsMaxActiveAmount=3,m_LandsraadContractsAbandonCooldownSeconds=2,m_LandsraadContractsDailyBonusPerDay=70,m_LandsraadContractsDailyBonusMax=70,m_LandsraadContractsDailyBonusReferenceTimestamp=1760572800,m_LandsraadContractsDailyBonusRefreshCycleLength=900,m_LandsraadContractsTimeToShowRewardInteractiveNotification=30.000000,m_LandsraadContractsTimeToShowErrorNotification=70.000000,m_LandsraadContractsTimeToShowPendingClaimRewardTutorial=300,m_LandsraadTaskRewardsData=\"/Game/Dune/Systems/Landsraad/DA_TaskRewardsDataAsset.DA_TaskRewardsDataAsset\",m_LandsraadHouseSelectContractDialogContentWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadHouseSelectContractDialog.W_LandsraadHouseSelectContractDialog_C\",m_LandsraadContractReportDialogContentWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadContractReportDialog.W_LandsraadContractReportDialog_C\",m_LandsraadClaimHouseRewardDialogWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadHouseRewardClaimDialog.W_LandsraadHouseRewardClaimDialog_C\",m_TaskGoalAmount=56000,m_ControlPointsPerCycle=2,m_LandsraadContractsUnlockGameplayTag=(TagName=\"Journey.LandsraadContractsUnlocked\"),m_LandsraadContractsNewMarkerGameplayTags=(GameplayTags=((TagName=\"DialogueFlags.Factions.LandsraadOnboardingActive\"))),m_ControlPointAreaMaterial=\"/Game/Dune/Systems/Landsraad/Materials/M_LandsRaadControlPointCapsule.M_LandsRaadControlPointCapsule\")",
].join("\n");

/** Section names the script replaces in a player's Game.ini. */
const CONFIG_SECTIONS = ["/Script/DuneSandbox.BuildingSettings", "/Script/DuneSandbox.InventorySystemSettings", "/Script/DuneSandbox.LandsraadSettings"] as const;

/** Keys that earlier versions of the server info panel asked players to add outside those sections; the script removes them. */
const RETIRED_GAME_KEYS = [
  "m_CycleStartHour", "m_CycleStartDay", "m_ItemDurabilityLossMultiplier", "SellOrderPricePercentageFee", "m_WaterConsumptionRate",
  "m_WaterConsumptionInStormMultiplier", "m_InventoryWeightMultiplier", "m_bShouldPlayersDropLootOnDefeat", "m_bShouldPlayersLoseItemsOnDeath",
  "m_FlourSandFieldsActivePercentage", "m_MaxGuildsAllowed", "m_bCrossMapRespawnDropItems",
] as const;

/** Engine.ini lines earlier versions asked players to add; the game's default vehicle limit applies now. */
const RETIRED_ENGINE_KEYS = ["Vehicle.MaxVehiclesPerPlayer"] as const;

const CONFIG_SCRIPT_NAME = "crimson-skies-config.ps1";

const psList = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(", ");

/**
 * PowerShell 5.1+ script (ASCII only, CRLF) that backs up the player's Game.ini and Engine.ini, replaces the
 * Crimson Skies sections in Game.ini, drops retired keys, and removes the old vehicle limit from Engine.ini.
 */
function buildConfigScript(): string {
  const lines = [
    "# Crimson Skies - Dune: Awakening player settings",
    "# Backs up Game.ini and Engine.ini, adds the server's Game.ini settings and removes lines the server no longer uses.",
    "# Close Dune: Awakening first. Right-click this file and choose 'Run with PowerShell'.",
    "$ErrorActionPreference = 'Stop'",
    "$dir = Join-Path $env:LOCALAPPDATA 'DuneSandbox\\Saved\\Config\\Windows'",
    "function Done([int]$code) { Write-Host ''; Read-Host 'Press Enter to close' | Out-Null; exit $code }",
    "if (Get-Process -Name 'DuneSandbox*' -ErrorAction SilentlyContinue) { Write-Host 'Dune: Awakening is running. Close the game completely, then run this again.' -ForegroundColor Yellow; Done 1 }",
    "try {",
    "  New-Item -ItemType Directory -Force -Path $dir | Out-Null",
    "  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'",
    "  $settings = @'",
    BUILDING_AND_INVENTORY_SECTIONS,
    "",
    LANDSRAAD_SECTION,
    "'@",
    `  $sections = @(${psList(CONFIG_SECTIONS)})`,
    `  $retiredGame = @(${psList(RETIRED_GAME_KEYS)})`,
    `  $retiredEngine = @(${psList(RETIRED_ENGINE_KEYS)})`,
    "  function Read-Lines([string]$path) { if (Test-Path $path) { Copy-Item $path \"$path.$stamp.bak\"; Write-Host \"Backed up $path\"; return @(Get-Content -LiteralPath $path) } return @() }",
    "  function Remove-Keys([string[]]$lines, [string[]]$keys, [string[]]$dropSections) {",
    "    $kept = New-Object System.Collections.Generic.List[string]",
    "    $skip = $false",
    "    foreach ($line in $lines) {",
    "      $t = $line.Trim()",
    "      if ($t -match '^\\[(.+)\\]$') { $skip = $dropSections -contains $Matches[1] }",
    "      if ($skip) { continue }",
    "      if ($t -match '^([^=;#]+?)\\s*=') { if ($keys -contains $Matches[1].Trim()) { continue } }",
    "      $kept.Add($line)",
    "    }",
    "    # Drop section headers left with nothing under them.",
    "    $clean = New-Object System.Collections.Generic.List[string]",
    "    for ($i = 0; $i -lt $kept.Count; $i++) {",
    "      if ($kept[$i].Trim() -match '^\\[.+\\]$') {",
    "        $j = $i + 1",
    "        while ($j -lt $kept.Count -and $kept[$j].Trim() -eq '') { $j++ }",
    "        if ($j -ge $kept.Count -or $kept[$j].Trim() -match '^\\[.+\\]$') { $i = $j - 1; continue }",
    "      }",
    "      $clean.Add($kept[$i])",
    "    }",
    "    while ($clean.Count -gt 0 -and $clean[$clean.Count - 1].Trim() -eq '') { $clean.RemoveAt($clean.Count - 1) }",
    "    return ,$clean",
    "  }",
    "  $game = Join-Path $dir 'Game.ini'",
    "  $gameLines = Remove-Keys (Read-Lines $game) $retiredGame $sections",
    "  if ($gameLines.Count -gt 0) { $gameLines.Add('') }",
    "  foreach ($line in ($settings -split \"`r?`n\")) { $gameLines.Add($line) }",
    "  [IO.File]::WriteAllLines($game, $gameLines)",
    "  Write-Host \"Updated $game\" -ForegroundColor Green",
    "  $engine = Join-Path $dir 'Engine.ini'",
    "  if (Test-Path $engine) {",
    "    $engineLines = Remove-Keys (Read-Lines $engine) $retiredEngine @()",
    "    [IO.File]::WriteAllLines($engine, $engineLines)",
    "    Write-Host \"Cleaned $engine\" -ForegroundColor Green",
    "  }",
    "  Write-Host 'Done. Start Dune: Awakening and join Crimson Skies.' -ForegroundColor Green",
    "  Done 0",
    "} catch {",
    "  Write-Host \"Something went wrong: $($_.Exception.Message)\" -ForegroundColor Red",
    "  Write-Host 'Your backups (*.bak) are next to the files. Ask staff in a ticket if you need help.'",
    "  Done 1",
    "}",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export { BUILDING_AND_INVENTORY_SECTIONS, CONFIG_SCRIPT_NAME, CONFIG_SECTIONS, LANDSRAAD_SECTION, RETIRED_ENGINE_KEYS, RETIRED_GAME_KEYS, buildConfigScript };
