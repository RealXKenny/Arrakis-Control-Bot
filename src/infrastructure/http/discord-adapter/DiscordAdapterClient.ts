import { URL } from "node:url";
import { createLogger } from "../../../client/logger.js";
import { readBoundedBody } from "../readBoundedBody.js";

const logger = createLogger("DISCORD ADAPTER");

interface DiscordAdapterActor {
  guildId?: string | null;
  channelId?: string | null;
  userId?: string;
  username?: string;
  roleIds?: string[];
  interactionId?: string;
  commandName?: string;
}

interface DiscordAdapterRequestBody {
  actor?: DiscordAdapterActor;
  characterName?: string;
  code?: string;
  [key: string]: unknown;
}

interface DiscordAdapterPlayerState {
  linked?: boolean;
  message?: string | null;
  pawnId?: string | number | null;
  controllerId?: string | number | null;
  characterName?: string | null;
  onlineStatus?: string | null;
  online?: boolean;
}

interface DiscordAdapterMutationResult {
  ok?: boolean;
  message?: string | null;
  error?: string | null;
  characterName?: string | null;
  character_name?: string | null;
  onlineStatus?: string | boolean | null;
  online_status?: string | boolean | null;
  expiresInSeconds?: number | null;
  controllerId?: string | number | null;
}

/**
 * The Console's answer to a verification code. Only an explicit `ok: true` counts as linked; anything else
 * (a missing or non-boolean `ok`, a non-JSON body) is a refusal, so a malformed reply never grants the role.
 */
type DiscordAdapterVerifyResult =
  | { ok: true; message: string | null; characterName: string | null; controllerId: string | number | null }
  | { ok: false; message: string };

const VERIFY_REFUSED_MESSAGE = "That verification code was not accepted. Request a new code and try again.";
/** Generous cap for a Console-supplied character name; Discord's own nickname limit is checked where it is applied. */
const MAX_CHARACTER_NAME_LENGTH = 64;

type DiscordAdapterCredentialCheck =
  | { ok: true }
  | { ok: false; status: number; code: string | null; message: string };

class DiscordAdapterClient {
  public readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    if (!baseUrl) {
      throw new Error("CONSOLE_URL is required for the Discord Adapter.");
    }

    if (!token) {
      throw new Error("ADAPTER_TOKEN is required for the Discord Adapter.");
    }

    this.baseUrl = new URL(baseUrl).toString();
    this.token = normalizeAdapterToken(token);

    if (!this.token) {
      throw new Error("ADAPTER_TOKEN is required for the Discord Adapter.");
    }
  }

  /**
   * Asks the Console's adapter health route whether it accepts our token, so a wrong ADAPTER_TOKEN
   * shows up as one clear startup warning instead of a failed button press later.
   */
  async checkCredential(): Promise<DiscordAdapterCredentialCheck> {
    try {
      await this.request("/api/integrations/discord/health", undefined, "GET");
      return { ok: true };
    } catch (error: unknown) {
      if (error instanceof DiscordAdapterError) {
        return { ok: false, status: error.status, code: getErrorCode(error.details), message: error.message };
      }
      return { ok: false, status: 0, code: null, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async linkPlayer(actor: DiscordAdapterActor, characterName: string): Promise<DiscordAdapterMutationResult> {
    return toMutationResult(
      await this.request("/api/integrations/discord/players/link", {
        actor,
        characterName,
      }),
    );
  }

  async verifyPlayerLink(actor: DiscordAdapterActor, code: string): Promise<DiscordAdapterVerifyResult> {
    return toVerifyResult(
      await this.request("/api/integrations/discord/players/link/verify", {
        actor,
        code,
      }),
    );
  }

  async unlinkPlayer(actor: DiscordAdapterActor): Promise<DiscordAdapterMutationResult> {
    return toMutationResult(await this.request("/api/integrations/discord/players/unlink", { actor }));
  }

  async getCurrentPlayer(actor: DiscordAdapterActor): Promise<DiscordAdapterPlayerState | null> {
    return toPlayerState(await this.request("/api/integrations/discord/players/me", { actor }));
  }

  private async request(route: string, body: DiscordAdapterRequestBody = {}, method: "GET" | "POST" = "POST"): Promise<unknown> {
    const startedAt = Date.now();

    logger.debug(`${method} ${route} requested.`, {
      bodyFields: Object.keys(body),
      hasActor: Boolean(body.actor),
      userId: body.actor?.userId ?? null,
      commandName: body.actor?.commandName ?? null,
    });

    let response: Response;

    try {
      response = await fetch(new URL(route, this.baseUrl), {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
          Authorization: `Bearer ${this.token}`,
        },
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error: unknown) {
      logger.error(`${method} ${route} network request failed after ${Date.now() - startedAt}ms.`, error);

      const errorMessage = error instanceof Error ? error.message : String(error);

      const errorCause = error instanceof Error ? error.name : "unknown";

      throw new DiscordAdapterError(`Discord Adapter network request failed: ${errorMessage}`, 0, {
        cause: errorCause,
      });
    }

    const data = await readResponse(response);

    if (!response.ok) {
      if (shouldLogResponseWarning(route, response.status, data)) {
        logger.warn(`${method} ${route} failed with HTTP ${response.status} after ${Date.now() - startedAt}ms.${credentialHint(response.status, getErrorCode(data))}`);
      }

      throw new DiscordAdapterError(getErrorMessage(data, response.status), response.status, data);
    }

    logger.debug(`${method} ${route} completed with HTTP ${response.status} in ${Date.now() - startedAt}ms.`);

    return data;
  }
}

const MAX_RESPONSE_BYTES = 1024 * 1024;
const RESPONSE_WARNING_INTERVAL_MS = 60_000;
const recentResponseWarnings = new Map<string, number>();

function shouldLogResponseWarning(route: string, status: number, data: unknown): boolean {
  const now = Date.now();
  const code = getErrorCode(data) ?? "unknown";
  const key = `${route}:${status}:${code}`;
  const previous = recentResponseWarnings.get(key);
  if (previous !== undefined && now - previous < RESPONSE_WARNING_INTERVAL_MS) return false;

  for (const [warningKey, warningAt] of recentResponseWarnings) {
    if (now - warningAt >= RESPONSE_WARNING_INTERVAL_MS) recentResponseWarnings.delete(warningKey);
  }
  recentResponseWarnings.set(key, now);
  return true;
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get("content-type") ?? "";
  const text = (await readBoundedBody(response, MAX_RESPONSE_BYTES, "Discord Adapter response is too large.")).toString("utf8");

  if (!contentType.includes("application/json")) {
    return text;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DiscordAdapterError(`Discord Adapter returned invalid JSON with HTTP ${response.status}.`, response.status, null);
  }
}

/** Pterodactyl variables and .env files often carry stray quotes, spaces or a pasted "Bearer " prefix. */
function normalizeAdapterToken(token: string): string {
  let value = token.trim();
  const quoted = /^(["'])(.*)\1$/s.exec(value);
  if (quoted) value = quoted[2].trim();
  return value.replace(/^Bearer\s+/i, "").trim();
}

function getErrorCode(data: unknown): string | null {
  if (typeof data === "object" && data !== null && typeof (data as Record<string, unknown>).code === "string") {
    return (data as Record<string, string>).code;
  }
  return null;
}

function credentialHint(status: number, code: string | null): string {
  if (code === "invalid_bot_token" || code === "missing_bot_token") {
    return " The Console rejected ADAPTER_TOKEN: set it to the same value as the Console's DUNE_DISCORD_ADAPTER_TOKEN (or the contents of its DUNE_DISCORD_ADAPTER_TOKEN_FILE / DUNE_BOT_API_TOKEN_FILE) and restart the bot.";
  }
  if (code === "bot_token_not_configured") {
    return " The Console has no adapter token configured: set DUNE_DISCORD_ADAPTER_TOKEN on the Console to the bot's ADAPTER_TOKEN.";
  }
  if (code === "adapter_disabled") {
    return " The Console's Discord adapter is off: set DUNE_DISCORD_ADAPTER_ENABLED=true on the Console.";
  }
  return status === 401 ? " Check that ADAPTER_TOKEN matches the Console's DUNE_DISCORD_ADAPTER_TOKEN." : "";
}

function getErrorMessage(data: unknown, status: number): string {
  if (typeof data === "object" && data !== null) {
    const record = data as Record<string, unknown>;

    if (typeof record.error === "string") {
      return record.error;
    }

    if (typeof record.reason === "string") {
      return record.reason;
    }
  }

  return `Adapter request failed with HTTP ${status}.`;
}

class DiscordAdapterError extends Error {
  public readonly status: number;
  public readonly details: unknown;

  constructor(message: string, status: number, details: unknown) {
    super(message);

    this.name = "DiscordAdapterError";

    this.status = status;
    this.details = details;

    Object.setPrototypeOf(this, DiscordAdapterError.prototype);
  }
}

function toMutationResult(value: unknown): DiscordAdapterMutationResult {
  const record = toRecord(value);

  return {
    ok: typeof record.ok === "boolean" ? record.ok : undefined,
    message: toNullableString(record.message),
    error: toNullableString(record.error),
    characterName: toNullableString(record.characterName),
    character_name: toNullableString(record.character_name),
    onlineStatus: toNullableStatus(record.onlineStatus),
    online_status: toNullableStatus(record.online_status),
    expiresInSeconds: toNullableNumber(record.expiresInSeconds),
    controllerId: toPlayerId(record.controllerId),
  };
}

function toVerifyResult(value: unknown): DiscordAdapterVerifyResult {
  const record = toRecord(value);
  const message = toNonEmptyString(record.message);

  if (record.ok === false) {
    return { ok: false, message: toNonEmptyString(record.error) ?? message ?? VERIFY_REFUSED_MESSAGE };
  }

  if (record.ok !== true) {
    // Dev note: "probably linked" is not a status; the spice must flow through an explicit ok.
    logger.warn("Verification reply had no boolean ok field; treating it as a refusal.", { responseType: Array.isArray(value) ? "array" : typeof value, responseFields: Object.keys(record) });
    return { ok: false, message: VERIFY_REFUSED_MESSAGE };
  }

  return {
    ok: true,
    message,
    characterName: toCharacterName(record.characterName) ?? toCharacterName(record.character_name),
    controllerId: toPlayerId(record.controllerId),
  };
}

function toNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Trimmed, control-character-free and bounded; anything else is dropped so it never reaches a nickname or log. */
function toCharacterName(value: unknown): string | null {
  const name = toNonEmptyString(value);
  if (!name || /\p{Cc}/u.test(name) || Array.from(name).length > MAX_CHARACTER_NAME_LENGTH) return null;
  return name;
}

function toPlayerState(value: unknown): DiscordAdapterPlayerState | null {
  const record = toRecord(value);

  if (Object.keys(record).length === 0) {
    return null;
  }

  return {
    linked: typeof record.linked === "boolean" ? record.linked : undefined,
    message: toNullableString(record.message),
    pawnId: toPlayerId(record.pawnId),
    controllerId: toPlayerId(record.controllerId),
    characterName: typeof record.characterName === "string" ? record.characterName : null,
    onlineStatus: typeof record.onlineStatus === "string" ? record.onlineStatus : null,
    online: typeof record.online === "boolean" ? record.online : undefined,
  };
}

function toPlayerId(value: unknown): string | number | null {
  return typeof value === "string" || typeof value === "number" ? value : null;
}

function toNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toNullableStatus(value: unknown): string | boolean | null {
  return typeof value === "string" || typeof value === "boolean" ? value : null;
}

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export { DiscordAdapterClient, DiscordAdapterError, credentialHint, normalizeAdapterToken };
export type { DiscordAdapterCredentialCheck, DiscordAdapterMutationResult, DiscordAdapterPlayerState, DiscordAdapterVerifyResult };
