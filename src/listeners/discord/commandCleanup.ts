import { Events, Listener, ApplicationCommandRegistries } from "@sapphire/framework";
import { isPrimaryShard } from "../../shared/process/shardIdentity.js";
import { cleanupLegacyCommands } from "../../support/commands/cleanupLegacyCommands.js";
import { scopedLogger } from "../../client/logger.js";

export class CommandCleanup extends Listener<typeof Events.ApplicationCommandRegistriesBulkOverwrite> {
  private running = false;
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.ApplicationCommandRegistriesBulkOverwrite }); }
  public override async run(_commands: unknown, guildId: string | null): Promise<void> {
    if (!isPrimaryShard() || guildId !== null || this.running || ApplicationCommandRegistries.getDefaultGuildIds()?.length) return;
    this.running = true;
    try {
      // Right-click "Apps" commands are not slash commands, so they are left out of the slash command check.
      const slashCommands = [...this.container.client.stores.get("commands").values()].filter((command) => command.supportsChatInputCommands());
      await cleanupLegacyCommands(this.container.client, new Set(slashCommands.map((command) => command.name)));
    } catch {
      scopedLogger(this.container.logger, "COMMANDS").warn("Could not finish old-command cleanup; startup will retry next time.");
    } finally { this.running = false; }
  }
}
