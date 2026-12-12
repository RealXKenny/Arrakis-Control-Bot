/**
 * Dune: Awakening patch notes. With `DUNE_UPDATES_CHANNEL_ID` set, the bot reads Funcom's patch notes from the
 * official site and posts each new update's full notes in its own thread in that channel: a forum post in a forum
 * channel (like the guide forums), or a message with a thread under it in a text or announcement channel.
 */
interface PatchNotesConfig {
  channelId: string;
  /** Minutes between two checks of Funcom's site (`PATCH_NOTES_CHECK_MINUTES`, 5-1440, default 30). */
  checkMinutes: number;
  /** Whether Public Test Client patch notes are posted too (`PATCH_NOTES_TEST_CLIENT`, on by default). */
  testClient: boolean;
  /**
   * Whether the bot posts every past update too (`PATCH_NOTES_BACKFILL`, on by default): it reads Funcom's whole
   * history once per start and posts each update it has not posted yet, oldest first. Off posts only new updates.
   */
  backfill: boolean;
}

const DEFAULT_CHECK_MINUTES = 30;

/** Undefined when `DUNE_UPDATES_CHANNEL_ID` is empty. Throws on a wrong value. */
function loadPatchNotesConfig(env: NodeJS.ProcessEnv): PatchNotesConfig | undefined {
  const channelId = clean(env.DUNE_UPDATES_CHANNEL_ID);
  if (!channelId) return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("DUNE_UPDATES_CHANNEL_ID must be a valid Discord channel ID.");
  return Object.freeze({
    channelId,
    checkMinutes: whole("PATCH_NOTES_CHECK_MINUTES", env.PATCH_NOTES_CHECK_MINUTES, DEFAULT_CHECK_MINUTES, 5, 1_440),
    testClient: toggle("PATCH_NOTES_TEST_CLIENT", env.PATCH_NOTES_TEST_CLIENT),
    backfill: toggle("PATCH_NOTES_BACKFILL", env.PATCH_NOTES_BACKFILL),
  });
}

/** An on/off setting that is on unless turned off. */
function toggle(name: string, value: string | undefined): boolean {
  const flag = clean(value).toLowerCase();
  if (flag && !["true", "1", "yes", "on", "false", "0", "no", "off"].includes(flag)) throw new Error(`${name} must be on or off.`);
  return !["false", "0", "no", "off"].includes(flag);
}

function whole(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  const text = clean(value);
  if (!text) return fallback;
  const number = Number(text);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return number;
}

function clean(value: string | undefined): string {
  return (value ?? "").replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

export { loadPatchNotesConfig };
export type { PatchNotesConfig };
