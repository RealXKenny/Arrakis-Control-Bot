import type { DiscordAdapterPlayerState } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import type { PlayerLinkRecord, PlayerLinkRecordStorage } from "../../../infrastructure/database/members/PlayerLinkRecordRepository.js";

/**
 * Link status for staff in `/userinfo` (#112): whether a member is linked, to which character, since when, and when
 * the link was last confirmed by the Console.
 *
 * - **Linked / not linked** comes from a live Console read (`players/me` through the Discord adapter, as the member),
 *   so it is never stale. A successful read is the "last checked" time and is remembered, so a later read that fails
 *   can still say when the link was last seen.
 * - **Since** is the time the bot accepted the member's verification code (`PlayerLinkRecordRepository`). The Console
 *   does not return its own link time, so links made before 2.1.1 or on the dashboard show "not recorded".
 * - A read that finds no link forgets the stored times, so an old link time never shows for a new link.
 *
 * Only staff ever see this; the caller decides that and answers privately.
 */
type LinkStatus =
  | { state: "linked"; characterName: string; online: boolean | null; linkedAt: Date | null; checkedAt: Date }
  | { state: "not-linked"; checkedAt: Date }
  | { state: "unavailable"; linkedAt: Date | null; lastCheckedAt: Date | null };

interface LinkStatusDeps {
  readPlayer(userId: string): Promise<DiscordAdapterPlayerState | null>;
  records: PlayerLinkRecordStorage | null;
  now?: () => Date;
  warn?: (message: string) => void;
}

async function readLinkStatus(userId: string, deps: LinkStatusDeps): Promise<LinkStatus> {
  const now = deps.now ?? (() => new Date());
  let record: PlayerLinkRecord | null = null;
  try {
    record = (await deps.records?.read(userId)) ?? null;
  } catch (error) {
    // The live status still answers; only the link time is missing.
    deps.warn?.(`Link record read failed: ${(error as Error).message}`);
  }
  let player: DiscordAdapterPlayerState | null;
  try {
    player = await deps.readPlayer(userId);
  } catch {
    return { state: "unavailable", linkedAt: record?.linkedAt ?? null, lastCheckedAt: record?.checkedAt ?? null };
  }
  const checkedAt = now();
  const name = typeof player?.characterName === "string" ? player.characterName.trim() : "";
  if (player?.linked !== true || !name) {
    if (record) await deps.records?.remove(userId).catch((error: Error) => deps.warn?.(`Link record removal failed: ${error.message}`));
    return { state: "not-linked", checkedAt };
  }
  await deps.records?.checked(userId).catch((error: Error) => deps.warn?.(`Link check record failed: ${error.message}`));
  const status = typeof player.onlineStatus === "string" ? player.onlineStatus.trim().toLowerCase() : "";
  const online = typeof player.online === "boolean" ? player.online : status ? status === "online" : null;
  return { state: "linked", characterName: name.slice(0, 64), online, linkedAt: record?.linkedAt ?? null, checkedAt };
}

const stamp = (date: Date, style: "F" | "R") => `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;

/** Plain markdown lines for the staff card. Character names are escaped so they cannot format or mention. */
function linkStatusLines(status: LinkStatus): string[] {
  if (status.state === "unavailable")
    return [
      "**Linked character:** Console unavailable right now",
      `**Linked since:** ${status.linkedAt ? stamp(status.linkedAt, "F") : "Not recorded"}`,
      `**Link last checked:** ${status.lastCheckedAt ? stamp(status.lastCheckedAt, "R") : "Never"}`,
    ];
  if (status.state === "not-linked") return ["**Linked character:** Not linked", `**Link last checked:** ${stamp(status.checkedAt, "R")}`];
  const name = status.characterName.replace(/[\\*_`~|>#[\]()<@]/g, (character) => `\\${character}`);
  const presence = status.online === null ? "" : status.online ? " (online)" : " (offline)";
  return [
    `**Linked character:** ${name}${presence}`,
    `**Linked since:** ${status.linkedAt ? stamp(status.linkedAt, "F") : "Not recorded (linked before 2.1.1 or on the dashboard)"}`,
    `**Link last checked:** ${stamp(status.checkedAt, "R")}`,
  ];
}

export { readLinkStatus, linkStatusLines, type LinkStatus, type LinkStatusDeps };
