import type { DiscordAdapterClient } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { credentialHint } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";

interface CredentialCheckLogger {
  info(message: string): void;
  warn(message: string): void;
}

/**
 * Checks once at startup that the Console accepts ADAPTER_TOKEN, so a token mismatch is one clear
 * warning in the startup log instead of a failed Link or Unlink button press later.
 */
async function checkAdapterCredential(adapter: DiscordAdapterClient | null, logger: CredentialCheckLogger): Promise<void> {
  if (!adapter) return;
  const result = await adapter.checkCredential();
  if (result.ok) {
    logger.info("Game console adapter accepted ADAPTER_TOKEN. Player linking is ready.");
    return;
  }
  const reason = result.status === 0 ? `could not be reached (${result.message})` : `answered HTTP ${result.status}${result.code ? ` ${result.code}` : ""}`;
  logger.warn(`Player linking will not work: the game console adapter ${reason}.${credentialHint(result.status, result.code)}`);
}

export { checkAdapterCredential };
