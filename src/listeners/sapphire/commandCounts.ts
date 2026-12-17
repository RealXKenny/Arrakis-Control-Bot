import { Events, Listener } from "@sapphire/framework";

/**
 * Counts every slash and context menu command that runs (#95), for the dashboard's bot metrics. Errors are counted
 * where they are handled, in `errors.ts`.
 */
class ChatInputCommandCount extends Listener<typeof Events.ChatInputCommandRun> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ChatInputCommandRun, name: "ChatInputCommandCount" });
  }
  public override run(): void {
    this.container.client.commandCounters?.recordCommand();
  }
}

class ContextMenuCommandCount extends Listener<typeof Events.ContextMenuCommandRun> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ContextMenuCommandRun, name: "ContextMenuCommandCount" });
  }
  public override run(): void {
    this.container.client.commandCounters?.recordCommand();
  }
}

export { ChatInputCommandCount, ContextMenuCommandCount };
