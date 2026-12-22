import { Events, Listener } from "@sapphire/framework";
import { PermissionFlagsBits, type Message } from "discord.js";

import { scopedLogger } from "../../client/logger.js";
import { CrossChannelSpam, crossChannelLimit } from "../../modules/moderation/automod/crossChannelSpam.js";
import { loadLogChannels } from "../../modules/audit/logChannels.js";

const TIMEOUT_MS = 10 * 60_000;

export class CrossChannelSpamMessages extends Listener<typeof Events.MessageCreate> {
  private detector: CrossChannelSpam | null = null;

  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageCreate }); }

  public override async run(message: Message): Promise<void> {
    if (!message.inGuild() || message.author.bot || !message.member) return;
    const limit = crossChannelLimit();
    if (limit === null) return;
    // Staff post the same notice in several channels on purpose.
    if (message.member.permissions.has(PermissionFlagsBits.ManageMessages)) return;
    this.detector ??= new CrossChannelSpam(limit);
    const copies = this.detector.record(`${message.guildId}:${message.author.id}`, message.content, message.channelId, message.id);
    if (!copies) return;
    const logger = scopedLogger(this.container.logger, "AUTOMOD");
    let timedOut = false;
    try {
      if (message.member.moderatable) {
        await message.member.timeout(TIMEOUT_MS, "Same message posted across several channels");
        timedOut = true;
      }
    } catch (error: unknown) {
      logger.error("Unable to time out a cross-channel spammer.", error);
    }
    await Promise.all(copies.map(async (copy) => {
      const channel = message.guild.channels.cache.get(copy.channelId);
      if (channel?.isTextBased()) await channel.messages.delete(copy.messageId).catch(() => undefined);
    }));
    const channels = loadLogChannels();
    const log = message.guild.channels.cache.get(channels.automod ?? channels.moderation ?? "");
    if (!log?.isSendable()) return;
    await log.send({
      content: `<@${message.author.id}> posted the same message in ${new Set(copies.map((copy) => copy.channelId)).size} channels within a minute. The copies were removed${timedOut ? " and they are timed out for 10 minutes" : "; I could not time them out"}.`,
      allowedMentions: { parse: [] },
    }).catch((error: unknown) => logger.error("Unable to report cross-channel spam.", error));
  }
}
