import { Events, Listener, type ChatInputCommandFinishPayload, type ContextMenuCommandFinishPayload } from "@sapphire/framework";
import type { ChatInputCommandInteraction, ContextMenuCommandInteraction } from "discord.js";

import { chatInputCommandPath } from "../../modules/system/CommandReplyTimes.js";

/**
 * Counts every slash and context menu command that runs (#95), for the dashboard's bot metrics, and per command and
 * day (#142) for its command usage list. Errors are counted
 * where they are handled, in `errors.ts`.
 */
class ChatInputCommandCount extends Listener<typeof Events.ChatInputCommandRun> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ChatInputCommandRun, name: "ChatInputCommandCount" });
  }
  public override run(interaction: ChatInputCommandInteraction): void {
    this.container.client.commandCounters?.recordCommand();
    // Usage per command and day (#142), by full path like the reply times.
    this.container.client.commandUsage?.record(chatInputCommandPath(interaction));
  }
}

class ContextMenuCommandCount extends Listener<typeof Events.ContextMenuCommandRun> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ContextMenuCommandRun, name: "ContextMenuCommandCount" });
  }
  public override run(interaction: ContextMenuCommandInteraction): void {
    this.container.client.commandCounters?.recordCommand();
    this.container.client.commandUsage?.record(interaction.commandName);
  }
}

/**
 * Reply times (#146): how long each command ran, as Sapphire measured it, by full command path. Failed runs count
 * too: a member waits just as long for an error.
 */
class ChatInputCommandReplyTime extends Listener<typeof Events.ChatInputCommandFinish> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ChatInputCommandFinish, name: "ChatInputCommandReplyTime" });
  }
  public override run(interaction: ChatInputCommandInteraction, _command: unknown, payload: ChatInputCommandFinishPayload): void {
    this.container.client.commandReplyTimes?.record(chatInputCommandPath(interaction), payload.duration);
  }
}

class ContextMenuCommandReplyTime extends Listener<typeof Events.ContextMenuCommandFinish> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ContextMenuCommandFinish, name: "ContextMenuCommandReplyTime" });
  }
  public override run(interaction: ContextMenuCommandInteraction, _command: unknown, payload: ContextMenuCommandFinishPayload): void {
    this.container.client.commandReplyTimes?.record(interaction.commandName, payload.duration);
  }
}

export { ChatInputCommandCount, ChatInputCommandReplyTime, ContextMenuCommandCount, ContextMenuCommandReplyTime };
