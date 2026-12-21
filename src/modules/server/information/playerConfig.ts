/**
 * The Game.ini and Engine.ini settings Crimson Skies asks players to add, shared by the server info panel and
 * the one-click PowerShell script attached to it, so the two can never drift apart.
 */
const BUILDING_SECTION = [
  "[/Script/DuneSandbox.BuildingSettings]",
  "m_BaseBackupToolMapRestriction=((Name=\"HaggaBasin\"), (Name=\"Editor_Default\"), (Name=\"IGW_Test_Small\"), (Name=\"DeepDesert\"), (Name=\"PolarCap_1\"))",
  "m_MaxNumLandclaimSegments=9",
  "m_BaseBackupToolTimeRestrictionInSeconds=1800",
  "m_bBuildingRestrictionLimitsEnabled=False",
].join("\n");

/** Optional: faster building and filling. Belongs under BuildingSettings; the script asks before adding it. */
const FAST_BUILD_LINES = [
  "m_DefaultBuildAndFillTimeInSeconds=0.100000",
  "m_BuildAndFillStartThresholdTimerInSeconds=0.100000",
  "m_BuildableBuildAndFillHoldTimes=((Short, 0.175000),(Medium, 0.50000),(Long, 1.2500000),(VeryLong, 1.2500000))",
].join("\n");

const GAME_MODE_AND_INVENTORY_SECTIONS = [
  "[/Script/DuneSandbox.DuneGameMode]",
  "m_ItemDurabilityLossMultiplier=0.5",
  "m_WaterConsumptionRate=0.5",
  "m_WaterConsumptionInStormMultiplier=2.0",
  "",
  "[/Script/DuneSandbox.InventorySystemSettings]",
  "PlayerInventoryStartingSize=80",
  "PlayerInventoryStartingVolumeCapacity=500.0",
].join("\n");

/** Game.ini as the panel shows it, without the optional fast build lines. */
const GAME_SECTIONS = `${BUILDING_SECTION}\n\n${GAME_MODE_AND_INVENTORY_SECTIONS}`;

const LANDSRAAD_SECTION = [
  "[/Script/DuneSandbox.LandsraadSettings]",
  "Data=(m_NumberOfWeeksTermRetention=4,m_NumberOfDecreesToNominate=3,m_NumberOfGuildsInHighscoreList=5,m_TermStartedMessage=(Name=\"LandsraadTermStarted\"),m_VotingStartedMessage=(Name=\"LandsraadVotingStarted\"),m_TaskProgressedMessage=(Name=\"LandsraadProgressNotification\"),m_DecreeActivatedMessage=(Name=\"LandsraadDecreeActivated\"),m_bIsPlayerVotingEnabled=True,m_bIsTerritoryControlEnabled=True,m_BoardLayouts=(/Script/DuneSandbox.BoardLayoutDataAsset'\"/Game/Dune/Systems/Landsraad/BoardLayouts/DefaultLandsraadBoardLayout.DefaultLandsraadBoardLayout\"'),m_LandsraadVotingPeriodDurationInSec=118500,m_VotingPeriodStartBeforeCoriolisCycleInSec=118800,m_LandsraadCycleDurationInSeconds=604800,m_LandsraadSuspendedPeriodDurationInSeconds=300,m_FirstTaskRevealDelayFromCompetitionStartInSeconds=0.000000,m_LandsraadRevealedTaskTimestampMinuteDifference=1,m_LandsraadTaskProgressUpdateFrequency=15.000000,m_LandsraadTaskDailyRevealFrequency=25.000000,m_LandsraadProgressFactionBalanceCurve=/Script/Engine.CurveFloat'\"/Game/Dune/Systems/Landsraad/Curve_LandsraadProgressFactionBalanceCurve.Curve_LandsraadProgressFactionBalanceCurve\"',m_LandsraadContractsPerVotingBlock=3,m_LandsraadContractsRepeatCooldownSeconds=900,m_LandsraadContractsMaxActiveAmount=3,m_LandsraadContractsAbandonCooldownSeconds=2,m_LandsraadContractsDailyBonusPerDay=70,m_LandsraadContractsDailyBonusMax=70,m_LandsraadContractsDailyBonusReferenceTimestamp=1760572800,m_LandsraadContractsDailyBonusRefreshCycleLength=900,m_LandsraadContractsTimeToShowRewardInteractiveNotification=30.000000,m_LandsraadContractsTimeToShowErrorNotification=70.000000,m_LandsraadContractsTimeToShowPendingClaimRewardTutorial=300,m_LandsraadTaskRewardsData=\"/Game/Dune/Systems/Landsraad/DA_TaskRewardsDataAsset.DA_TaskRewardsDataAsset\",m_LandsraadHouseSelectContractDialogContentWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadHouseSelectContractDialog.W_LandsraadHouseSelectContractDialog_C\",m_LandsraadContractReportDialogContentWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadContractReportDialog.W_LandsraadContractReportDialog_C\",m_LandsraadClaimHouseRewardDialogWidget=\"/Game/Dune/GUI/Widgets/Menus/Gameplay/PlayerMenu/Landsraad/W_LandsraadHouseRewardClaimDialog.W_LandsraadHouseRewardClaimDialog_C\",m_TaskGoalAmount=56000,m_ControlPointsPerCycle=2,m_LandsraadContractsUnlockGameplayTag=(TagName=\"Journey.LandsraadContractsUnlocked\"),m_LandsraadContractsNewMarkerGameplayTags=(GameplayTags=((TagName=\"DialogueFlags.Factions.LandsraadOnboardingActive\"))),m_ControlPointAreaMaterial=\"/Game/Dune/Systems/Landsraad/Materials/M_LandsRaadControlPointCapsule.M_LandsRaadControlPointCapsule\")",
].join("\n");

const ENGINE_SECTION = ["[ConsoleVariables]", "Vehicle.MaxVehiclesPerPlayer=100"].join("\n");

/** Section names the script replaces in a player's Game.ini. */
const CONFIG_SECTIONS = [
  "/Script/DuneSandbox.BuildingSettings", "/Script/DuneSandbox.DuneGameMode", "/Script/DuneSandbox.InventorySystemSettings", "/Script/DuneSandbox.LandsraadSettings",
] as const;

/** Keys that earlier versions of the server info panel asked players to add outside those sections; the script removes them. */
const RETIRED_GAME_KEYS = [
  "m_CycleStartHour", "m_CycleStartDay", "m_bShouldPlayersDropLootOnDefeat", "m_bShouldPlayersLoseItemsOnDeath",
  "m_FlourSandFieldsActivePercentage", "m_MaxGuildsAllowed", "m_bCrossMapRespawnDropItems",
] as const;

/** Engine.ini keys the script sets; any older value is replaced. */
const ENGINE_KEYS = ["Vehicle.MaxVehiclesPerPlayer"] as const;

const FAST_BUILD_KEYS = FAST_BUILD_LINES.split("\n").map((line) => line.slice(0, line.indexOf("=")));
const BUILDING_HEADER = "/Script/DuneSandbox.BuildingSettings";
const LANDSRAAD_HEADER = "/Script/DuneSandbox.LandsraadSettings";
const ENGINE_HEADER = "ConsoleVariables";
const MAX_LIVE_LINE = 400;

/** The client settings live from the server (the RedBlink Console's generated `Game.ini` / `Engine.ini` lines). */
interface LiveClientConfig { clientGame: string | null; clientEngine: string | null }

/** The settings players are asked to use: the lines above with the server's live client settings laid over them. */
interface PlayerConfig {
  /** `[BuildingSettings]` without the optional fast build lines. */
  building: string;
  fastBuild: string;
  /** Every other Game.ini section except Landsraad (DuneGameMode, inventory and any the server adds). */
  rest: string;
  landsraad: string;
  /** Game.ini as the panel shows it, without fast build and Landsraad. */
  gameSections: string;
  engine: string;
  /** Game.ini sections the script replaces. */
  sections: string[];
  /** Engine.ini keys the script sets. */
  engineKeys: string[];
  /** Keys older panels asked for that the current settings no longer use. */
  retiredGameKeys: string[];
}

interface IniSection { name: string; lines: string[] }

/** `key` of an ini line, without Unreal's `+`/`-`/`.`/`!` array prefix; null for comments and junk. */
function iniKey(line: string): { op: string; key: string } | null {
  const match = /^([+\-.!]?)([A-Za-z0-9_.:/]+)\s*=/.exec(line);
  return match ? { op: match[1]!, key: match[2]! } : null;
}

/**
 * Sections of an ini text. Live text only keeps plain printable ASCII setting lines (no backticks, no PowerShell
 * here-string ends), so it can sit inside the panel's code blocks and the script as it is.
 */
function iniSections(text: string, live = false): IniSection[] {
  const sections: IniSection[] = [];
  let current: IniSection | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    if (live && (line.length > MAX_LIVE_LINE || !/^[\x20-\x7E]+$/.test(line) || line.includes("`") || line.startsWith("'@"))) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      current = sections.find((section) => section.name === header[1]!) ?? { name: header[1]!, lines: [] };
      if (!sections.includes(current)) sections.push(current);
      continue;
    }
    if (!current || (live && !iniKey(line))) continue;
    current.lines.push(line);
  }
  return sections;
}

/** Sets each live line in the matching section: a key is replaced in place, an array entry (`+key=`) added once. */
function overlay(sections: IniSection[], live: IniSection[], fastBuild: string[]): void {
  for (const liveSection of live) {
    for (const line of liveSection.lines) {
      const key = iniKey(line)!;
      if (liveSection.name === BUILDING_HEADER && key.op === "" && FAST_BUILD_KEYS.includes(key.key)) {
        const index = fastBuild.findIndex((existing) => iniKey(existing)?.key === key.key);
        fastBuild[index] = line;
        continue;
      }
      let target = sections.find((section) => section.name === liveSection.name);
      if (!target) {
        target = { name: liveSection.name, lines: [] };
        sections.push(target);
      }
      if (key.op === "+") {
        if (!target.lines.includes(line)) target.lines.push(line);
        continue;
      }
      const index = target.lines.findIndex((existing) => { const other = iniKey(existing); return other?.op === key.op && other.key === key.key; });
      if (index >= 0) target.lines[index] = line;
      else target.lines.push(line);
    }
  }
}

const renderSections = (sections: IniSection[]): string => sections.filter((section) => section.lines.length > 0).map((section) => [`[${section.name}]`, ...section.lines].join("\n")).join("\n\n");

/**
 * The player settings to show and script. Without a live reading these are exactly the lines above. With one, every
 * client setting the server reports replaces the line with the same key (or is added), so a change on the server
 * reaches the panel, the script and the change notice without editing this file. Lines the server does not report
 * (such as the Landsraad table or the optional fast build) stay as written here.
 */
function resolvePlayerConfig(live?: LiveClientConfig | null): PlayerConfig {
  const game = iniSections(`${BUILDING_SECTION}\n\n${GAME_MODE_AND_INVENTORY_SECTIONS}\n\n${LANDSRAAD_SECTION}`);
  const engine = iniSections(ENGINE_SECTION);
  const fastBuild = FAST_BUILD_LINES.split("\n");
  if (live?.clientGame) overlay(game, iniSections(live.clientGame, true), fastBuild);
  // Dev note: Engine.ini only takes console variables; anything else from the server is left in the sand.
  if (live?.clientEngine) overlay(engine, iniSections(live.clientEngine, true).filter((section) => section.name === ENGINE_HEADER), fastBuild);

  const building = renderSections(game.filter((section) => section.name === BUILDING_HEADER));
  const rest = renderSections(game.filter((section) => section.name !== BUILDING_HEADER && section.name !== LANDSRAAD_HEADER));
  const used = new Set([...game, ...engine].flatMap((section) => section.lines.map((line) => iniKey(line)?.key)));
  return {
    building,
    fastBuild: fastBuild.join("\n"),
    rest,
    landsraad: renderSections(game.filter((section) => section.name === LANDSRAAD_HEADER)),
    gameSections: [building, rest].filter(Boolean).join("\n\n"),
    engine: renderSections(engine),
    sections: game.filter((section) => section.lines.length > 0).map((section) => section.name),
    engineKeys: [...new Set(engine.flatMap((section) => section.lines.map((line) => iniKey(line)?.key ?? "")).filter(Boolean))],
    retiredGameKeys: RETIRED_GAME_KEYS.filter((key) => !used.has(key)),
  };
}

const CONFIG_SCRIPT_NAME = "crimson-skies-config.ps1";

const psList = (values: readonly string[]): string => values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");

/**
 * PowerShell 5.1+ script (ASCII only, CRLF) that backs up the player's Game.ini and Engine.ini, replaces the
 * Crimson Skies sections in Game.ini (asking whether to add fast build), drops retired keys, and sets the
 * vehicle limit under [ConsoleVariables] in Engine.ini.
 */
function buildConfigScript(config: PlayerConfig = resolvePlayerConfig()): string {
  const lines = [
    "# Crimson Skies - Dune: Awakening player settings",
    "# Backs up Game.ini and Engine.ini, adds the server's settings to both and asks whether you want fast build.",
    "# Close Dune: Awakening first. Right-click this file and choose 'Run with PowerShell'.",
    "$ErrorActionPreference = 'Stop'",
    "$dir = Join-Path $env:LOCALAPPDATA 'DuneSandbox\\Saved\\Config\\Windows'",
    "function Done([int]$code) { Write-Host ''; Read-Host 'Press Enter to close' | Out-Null; exit $code }",
    "if (Get-Process -Name 'DuneSandbox*' -ErrorAction SilentlyContinue) { Write-Host 'Dune: Awakening is running. Close the game completely, then run this again.' -ForegroundColor Yellow; Done 1 }",
    "try {",
    "  New-Item -ItemType Directory -Force -Path $dir | Out-Null",
    "  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'",
    "  $building = @'",
    config.building,
    "'@",
    "  $fastBuild = @'",
    config.fastBuild,
    "'@",
    "  $rest = @'",
    [config.rest, config.landsraad].filter(Boolean).join("\n\n"),
    "'@",
    "  $engineSettings = @'",
    config.engine,
    "'@",
    `  $sections = @(${psList(config.sections)})`,
    `  $retiredGame = @(${psList(config.retiredGameKeys)})`,
    `  $engineKeys = @(${psList(config.engineKeys)})`,
    "  Write-Host 'Fast build makes building and filling much quicker. It is optional.'",
    "  $answer = Read-Host 'Do you want fast build? (y/n)'",
    "  $wantFast = $answer.Trim() -match '^(y|yes)$'",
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
    "  function Add-Text($list, [string]$text) { if ($list.Count -gt 0) { $list.Add('') }; foreach ($line in ($text -split \"`r?`n\")) { $list.Add($line) } }",
    "  $game = Join-Path $dir 'Game.ini'",
    "  $gameLines = Remove-Keys (Read-Lines $game) $retiredGame $sections",
    "  $gameText = $building",
    "  if ($wantFast) { $gameText = $gameText + \"`r`n\" + $fastBuild }",
    "  $gameText = $gameText + \"`r`n`r`n\" + $rest",
    "  Add-Text $gameLines $gameText",
    "  [IO.File]::WriteAllLines($game, $gameLines)",
    "  if ($wantFast) { Write-Host \"Updated $game (with fast build)\" -ForegroundColor Green } else { Write-Host \"Updated $game (normal build speed)\" -ForegroundColor Green }",
    "  $engine = Join-Path $dir 'Engine.ini'",
    "  $engineLines = Remove-Keys (Read-Lines $engine) $engineKeys @()",
    "  $header = -1",
    "  for ($i = 0; $i -lt $engineLines.Count; $i++) { if ($engineLines[$i].Trim() -eq '[ConsoleVariables]') { $header = $i; break } }",
    "  $engineValues = @($engineSettings -split \"`r?`n\" | Select-Object -Skip 1)",
    "  if ($header -ge 0) { $engineLines.InsertRange($header + 1, [string[]]$engineValues) } else { Add-Text $engineLines $engineSettings }",
    "  [IO.File]::WriteAllLines($engine, $engineLines)",
    "  Write-Host \"Updated $engine\" -ForegroundColor Green",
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

export {
  BUILDING_SECTION, iniKey, iniSections, resolvePlayerConfig, type LiveClientConfig, type PlayerConfig, CONFIG_SCRIPT_NAME, CONFIG_SECTIONS, ENGINE_KEYS, ENGINE_SECTION, FAST_BUILD_LINES, GAME_MODE_AND_INVENTORY_SECTIONS, GAME_SECTIONS,
  LANDSRAAD_SECTION, RETIRED_GAME_KEYS, buildConfigScript,
};
