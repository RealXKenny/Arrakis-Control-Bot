import path from "node:path";
import { Shard, ShardingManager } from "discord.js";

import { loadEnvironment } from "./infrastructure/config/environment.js";
import { createLogger } from "./client/logger.js";
import { monitorParentProcess } from "./shared/process/parentProcessMonitor.js";
import { startShardManager } from "./client/shardManagerStartup.js";

const REQUIRED_ENVIRONMENT = ["TOKEN", "CONSOLE_URL", "CONSOLE_API_KEY"];
const SHARD_ENTRYPOINT = path.join(import.meta.dirname, "client", `shard${path.extname(import.meta.filename)}`);
const SHUTDOWN_TIMEOUT_MS = 12_000;

const environment = loadEnvironment(REQUIRED_ENVIRONMENT);
const logger = createLogger("SHARD MANAGER", environment.logLevel);
const manager = createShardManager(environment);

let isStopping = false;

registerShutdownHandlers();
registerShardEvents(manager);
registerProcessSafety();
monitorParentProcess(() => stopAll("parent process exit", 0));
void startShardManager(
  manager,
  (error) => logger.error("Unable to spawn Discord shards.", error),
  () => stopAll("startup failure", 1),
);

function createShardManager(config: typeof environment): ShardingManager {
  return new ShardingManager(SHARD_ENTRYPOINT, {
    token: config.discordToken,
    totalShards: config.totalShards,
  });
}

function registerShutdownHandlers(): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
    process.once(signal, () => stopAll(signal, 0));
  }
}

function registerShardEvents(shardManager: ShardingManager): void {
  shardManager.on("shardCreate", (shard: Shard) => {
    shard.on("ready", () => {
      logger.info(`Discord shard ${shard.id} is ready.`);
    });

    shard.on("death", () => {
      if (!isStopping) {
        logger.error(`Discord shard ${shard.id} process exited unexpectedly.`);
      }
    });

  });
}

function stopAll(signal: NodeJS.Signals | "SIGBREAK" | "parent process exit" | "startup failure", exitCode: number): void {
  if (isStopping) {
    return;
  }

  isStopping = true;
  logger.info(`Received ${signal}; stopping Discord shards.`);

  const shards = [...manager.shards.values()];
  const shardDeaths = shards.map(
    (shard) =>
      new Promise<void>((resolve) => {
        if (!shard.process) {
          resolve();
          return;
        }

        shard.once("death", () => resolve());
        shard.kill();
      }),
  );

  const timeout = new Promise<void>((resolve) => {
    setTimeout(() => {
      logger.warn("Shard shutdown timed out; forcing remaining child processes to exit.");

      for (const shard of shards) {
        shard.process?.kill("SIGKILL");
      }

      resolve();
    }, SHUTDOWN_TIMEOUT_MS);
  });

  void Promise.race([Promise.all(shardDeaths), timeout]).finally(() => {
    process.exit(exitCode);
  });
}

function registerProcessSafety(): void {
  process.on("unhandledRejection", (error: unknown) => {
    logger.fatal("Unhandled promise rejection in shard manager; shutting down.", error);
    stopAll("SIGTERM", 1);
  });

  process.on("uncaughtException", (error: Error) => {
    logger.fatal("Uncaught exception in shard manager; shutting down.", error);
    stopAll("SIGTERM", 1);
  });
}
