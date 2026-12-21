/**
 * The chatbot answering in game chat. A player types the trigger word (default "Arrakis") at the
 * start of a map chat message, followed by a question, and the bot answers in the same map's chat.
 * On by default whenever both the chat bridge (`RABBITMQ_URL`) and the chatbot are on; set
 * `GAME_CHAT_AI=off` to keep it out of the game.
 */
interface GameChatAiConfig {
  /** Word a map chat message must start with, compared without case. */
  trigger: string;
  /** Seconds a player waits between two questions. */
  cooldownSeconds: number;
  /** Most answers per map per minute, so a crowd can't flood map chat. */
  perMapPerMinute: number;
  /** Longest answer posted in game chat, in characters, tag and player name included. */
  maxLength: number;
  /** Tag in front of every answer so players can tell it is the bot. */
  tag: string;
  /** Also answer in guild chat (heard through chat.intercept, answered on `chat.guild.<id>`). Needs extra broker permissions. */
  guildChat: boolean;
  /** Game guild IDs to listen to. Empty means every guild the Console lists, re-read every 10 minutes. */
  guildIds: readonly string[];
}

function loadGameChatAiConfig(env: NodeJS.ProcessEnv): GameChatAiConfig | undefined {
  const flag = clean(env.GAME_CHAT_AI).toLowerCase();
  if (flag && ["false", "0", "no", "off"].includes(flag)) return undefined;
  if (flag && !["true", "1", "yes", "on"].includes(flag)) throw new Error("GAME_CHAT_AI must be on or off.");

  const trigger = clean(env.GAME_CHAT_AI_TRIGGER) || "Arrakis";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,23}$/u.test(trigger)) throw new Error("GAME_CHAT_AI_TRIGGER must be 1-24 letters, digits, spaces, dashes or underscores, starting with a letter or digit.");

  const tag = env.GAME_CHAT_AI_TAG === undefined ? "Arrakis AI" : clean(env.GAME_CHAT_AI_TAG);
  if (tag.length > 40 || [...tag].some((character) => character.charCodeAt(0) < 32 || "[]".includes(character))) throw new Error("GAME_CHAT_AI_TAG must be at most 40 characters with no brackets or control characters.");

  const guildFlag = clean(env.GAME_CHAT_AI_GUILD_CHAT).toLowerCase();
  if (guildFlag && !["true", "1", "yes", "on", "false", "0", "no", "off"].includes(guildFlag)) throw new Error("GAME_CHAT_AI_GUILD_CHAT must be on or off.");
  const guildIds = [...new Set(clean(env.GAME_CHAT_AI_GUILD_IDS).split(/[\s,]+/).filter(Boolean))];
  const badGuild = guildIds.find((id) => !/^[A-Za-z0-9_-]{1,64}$/.test(id));
  if (badGuild) throw new Error(`GAME_CHAT_AI_GUILD_IDS has an invalid guild ID: ${badGuild.slice(0, 30)}`);

  return Object.freeze({
    trigger,
    guildChat: ["true", "1", "yes", "on"].includes(guildFlag),
    guildIds: Object.freeze(guildIds),
    tag,
    cooldownSeconds: whole("GAME_CHAT_AI_COOLDOWN_SECONDS", env.GAME_CHAT_AI_COOLDOWN_SECONDS, 15, 0, 3_600),
    perMapPerMinute: whole("GAME_CHAT_AI_PER_MAP_PER_MINUTE", env.GAME_CHAT_AI_PER_MAP_PER_MINUTE, 6, 1, 60),
    maxLength: whole("GAME_CHAT_AI_MAX_LENGTH", env.GAME_CHAT_AI_MAX_LENGTH, 400, 80, 2_000),
  });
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

export { loadGameChatAiConfig };
export type { GameChatAiConfig };
