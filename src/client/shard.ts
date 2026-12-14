import { shardId as currentShardId } from "../shared/process/shardIdentity.js";
import { loadEnvironment } from "../infrastructure/config/environment.js";
import { createBotApplication } from "./BotApplication.js";
import { createLogger, type Logger } from "./logger.js";
import { monitorParentProcess } from "../shared/process/parentProcessMonitor.js";
import { applySavedSettingOverrides } from "../modules/system/settingOverrides.js";

const REQUIRED_ENVIRONMENT = ["TOKEN", "CONSOLE_URL", "CONSOLE_API_KEY"] as const;
// Channel and role picks saved from the portal's Bot page replace the environment values before they are checked.
const overrides = await applySavedSettingOverrides();
const config = loadEnvironment([...REQUIRED_ENVIRONMENT]);
const shardId = currentShardId();
const logger = createLogger(`SHARD ${shardId}`, config.logLevel);
if (overrides.error) logger.warn(`Saved portal settings could not be read; using the environment values. ${overrides.error}`);
else if (overrides.changed.length) logger.info(`Using ${overrides.changed.length} channel and role setting(s) from the portal: ${overrides.changed.join(", ")}.`);
const application = createBotApplication(config);

registerProcessHandlers(application, logger);
startApplication(application, logger);

function registerProcessHandlers(app: ReturnType<typeof createBotApplication>, appLogger: Logger): void {
  let isShuttingDown = false;

  process.once("SIGINT", () => void shutdownAndExit("SIGINT"));

  process.once("SIGTERM", () => void shutdownAndExit("SIGTERM"));

  process.once("SIGBREAK", () => void shutdownAndExit("SIGBREAK"));

  process.once("disconnect", () => void shutdownAndExit("parent IPC disconnect"));

  monitorParentProcess(() => void shutdownAndExit("parent process exit"));

  process.on("unhandledRejection", (error: unknown) => {
    appLogger.fatal("Unhandled promise rejection; shutting down.", error);
    void shutdownAndExit("unhandled rejection", 1);
  });

  process.on("uncaughtException", (error: Error) => {
    appLogger.fatal("Uncaught exception; shutting down.", error);
    void shutdownAndExit("uncaught exception", 1);
  });

  async function shutdownAndExit(signal: string, exitCode = 0): Promise<void> {
    if (isShuttingDown) return;
    isShuttingDown = true;

    await app.shutdown(signal, exitCode);
    process.exit(exitCode);
  }
}

function startApplication(app: ReturnType<typeof createBotApplication>, appLogger: Logger): void {
  app.start().catch((error: unknown) => {
    appLogger.error("Unable to start the shard.", error);

    void shutdownAfterFailure();

    async function shutdownAfterFailure(): Promise<void> {
      await app.shutdown("startup failure", 1);
      process.exit(1);
    }
  });
}
