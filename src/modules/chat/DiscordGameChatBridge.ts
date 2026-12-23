import { quietRepeats } from "../../shared/logging/quietRepeats.js";
import { Events, type Client, type Message } from "discord.js";
import type { ChatBridgeConfig } from "../../infrastructure/config/chatBridge.js";
import type { RelayCapabilities, RelayFilter } from "./relay-settings/relaySettings.js";
import { GameChatConnection } from "../../infrastructure/amqp/GameChatConnection.js";
import type { MessageProperties } from "amqplib";
import { readableForGame, type ReadableAttachment, type ReadableLookups } from "./readableGameText.js";
import { decodeGameChat, decodeGuildChat, decodeProximityChat, encodeGuildChat, encodeMapChat, formatDiscordRelay, guildChatExchange, isProximityChannelType, peekChatChannelType, PROXIMITY_EXCHANGE, type GameChatMessage } from "./gameChatProtocol.js";
import { mapChatLabel } from "./mapChatLabel.js";
import { ChatRelayWebhooks } from "./ChatRelayWebhooks.js";
import { GameRelayGuard } from "./gameRelayGuard.js";
import { loadAutoModConfig } from "../../infrastructure/config/automod.js";
import type { ChatAvatars } from "./ChatAvatars.js";
import { relayAvatarUrl, relayFallbackLine, relayWebhookName, relayWebhookText } from "./chatRelayLook.js";
import type { GameChatAssistant, GameChatPlace } from "./GameChatAssistant.js";
import { plainMessage } from "../../shared/discord/panelMessages.js";

/** Where the guild chat listener learns which game guilds to listen to. */
export interface GuildChatSource {
  /** Game guild IDs, as used in `chat.guild.<id>`. */
  guildIds: () => Promise<string[]>;
  refreshMs: number;
}

/**
 * Guild chat channels (#81): which Discord channel a game guild's chat goes to, and back. Implemented by
 * `GuildChatChannelService`.
 */
export interface GuildChatChannels {
  /** Game guild IDs that have a channel, so the listener binds their chats. */
  gameGuildIds(): string[];
  routeForGameGuild(gameGuildId: string): { guildId: string; channelId: string } | undefined;
  routeForChannel(channelId: string): { guildId: string; gameGuildId: string; roleId: string } | undefined;
}

/** How often the listener re-checks its guild list when only guild chat channels need it. */
const GUILD_CHANNEL_REFRESH_MS = 5 * 60_000;

/** Most guild chat exchanges one listener binds. */
const MAX_GUILDS = 500;

const MAP_KEY = /^[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/;

/**
 * What the relay may know about a message's attachments (#138): the type, the file name for its extension and the
 * spoiler flag. Never the URL or the data, so nothing from the picture itself reaches the game.
 */
function relayAttachments(message: Message): ReadableAttachment[] {
  // Partial messages (and the tests' plain objects) may lack the collection or the spoiler getter.
  return [...(message.attachments?.values() ?? [])].map((attachment) => ({
    contentType: attachment.contentType ?? null,
    name: attachment.name ?? null,
    // Discord marks a spoiler with the `SPOILER_` file name prefix; the newer IsSpoiler flag is not always set.
    spoiler: Boolean(attachment.spoiler) || /^SPOILER_/i.test(attachment.name ?? ""),
  }));
}

export class DiscordGameChatBridge {
  private connection?: GameChatConnection;
  private interceptConnection?: GameChatConnection;
  private readonly typesSeen = new Set<string>();
  private readonly seen = new Set<string>();
  private readonly inFlight = new Set<string>();
  private assistant?: GameChatAssistant;
  private readonly guard = new GameRelayGuard(() => loadAutoModConfig().blockedWords);
  private guildSource?: GuildChatSource;
  private guildChannels?: GuildChatChannels;
  private guildConnection?: GameChatConnection;
  private guildExchanges: string[] = [];
  private guildTimer?: NodeJS.Timeout;
  private guildRefresh?: Promise<void>;
  private stopping = false;
  private aiReplies = 0;
  private readonly webhooks?: ChatRelayWebhooks;
  private avatars?: ChatAvatars;
  /** Staff choices of which game chats each bridge channel carries (#114); without it every channel carries everything. */
  private relay?: RelayFilter;
  private readonly onMessage = (message: Message): void => {
    void this.sendToGame(message).catch(() => this.warn("Unexpected Discord chat relay failure."));
  };

  private readonly warn: (message: string) => void;

  public constructor(
    private readonly client: Client,
    private readonly config: ChatBridgeConfig,
    warn: (message: string) => void,
    private readonly info: (message: string) => void = () => undefined,
    private readonly ownerRoleId?: string,
    private readonly resolvePlayerName: (sender: string) => Promise<string> = (sender) => Promise.resolve(sender),
  ) {
    // The bridge holds up to three connections to one broker, so an outage would otherwise be reported three times.
    const print = quietRepeats(60_000);
    this.warn = (message) => { if (print(message)) warn(message); };
    if (config.webhooks !== false) this.webhooks = new ChatRelayWebhooks(client, info);
  }

  public start(): void {
    if (this.connection || this.interceptConnection) return;
    // Dev note: Only the shard holding the map gets to lead the caravan.
    const routes = this.config.routes.filter((route) => this.client.guilds.cache.has(route.guildId));
    const proximity = this.config.proximity;
    const proximityRoutes = (proximity?.routes ?? []).filter((route) => this.client.guilds.cache.has(route.guildId));
    if (!routes.length && !proximityRoutes.length) {
      this.info("Chat bridge inactive on this shard: no configured guilds are present.");
      return;
    }
    this.info(`${new Set(routes.map((route) => route.map)).size} map(s) linked across ${new Set(routes.map((route) => route.channelId)).size} Discord channel(s).`);
    this.info(this.config.displayName ? "Chat bridge uses an explicit game display name; native player-name lookup is disabled in the payload." : "Chat bridge uses native game player-name lookup.");
    if (proximity) {
      const where = proximityRoutes.length ? `${new Set(proximityRoutes.map((route) => route.channelId)).size} dedicated Discord channel(s)` : "each map's bridge channel";
      this.info(`Proximity chat relay is on (receive-only) and posts to ${where}${proximity.intercept ? "; listening on chat.intercept for chat.proximity" : ""}.`);
    }
    const maps = [...new Set([...routes.map((route) => route.map), ...proximityRoutes.flatMap((route) => route.map ? [route.map] : [])])];
    if (maps.length) {
      this.connection = new GameChatConnection({ ...this.config, routes }, (map, body) => this.sendToDiscord(map, body), this.warn, this.info, { kind: "map", maps });
      this.connection.start();
    }
    if (proximity?.intercept) {
      // Dev note: A refused intercept listener must never take map chat down with it.
      this.interceptConnection = new GameChatConnection(this.config, (key, body, properties) => this.sendInterceptToDiscord(key, body, properties), this.warn, this.info, { kind: "intercept", exchanges: [PROXIMITY_EXCHANGE] });
      this.interceptConnection.start();
    }
    this.client.on(Events.MessageCreate, this.onMessage);
    // Guild chat is heard for the game chat AI (its own guild list) and for guild chat channels (#81, their guilds).
    const assistantGuilds = this.assistant ? this.guildSource : undefined;
    if ((assistantGuilds || this.guildChannels) && routes.length) {
      void this.refreshGuilds();
      const refreshMs = Math.min(assistantGuilds?.refreshMs ?? Infinity, this.guildChannels ? GUILD_CHANNEL_REFRESH_MS : Infinity);
      this.guildTimer = setInterval(() => void this.refreshGuilds(), refreshMs);
      this.guildTimer.unref();
    }
  }

  /** Re-reads the game's guild list and, when it changed, restarts the guild chat listener with exactly those guilds. */
  /** True when at least one of the bridge's RabbitMQ connections is open. */
  public isConnected(): boolean {
    return Boolean(this.connection?.connected || this.interceptConnection?.connected || this.guildConnection?.connected);
  }

  public refreshGuilds(): Promise<void> {
    this.guildRefresh ??= (async () => {
      const source = this.assistant ? this.guildSource : undefined;
      if (!source && !this.guildChannels) return;
      let exchanges: string[];
      try {
        const listed = source ? await source.guildIds() : [];
        const ids = [...new Set([...listed, ...(this.guildChannels?.gameGuildIds() ?? [])])].filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id));
        if (ids.length > MAX_GUILDS) this.warn(`Guild chat listens to the first ${MAX_GUILDS} of ${ids.length} guilds.`);
        exchanges = ids.slice(0, MAX_GUILDS).map(guildChatExchange).sort();
      } catch {
        this.warn("Guild chat could not read the game's guild list; it keeps the guilds it already listens to.");
        return;
      }
      if (this.stopping || exchanges.join() === this.guildExchanges.join()) return;
      const old = this.guildConnection;
      this.guildConnection = undefined;
      this.guildExchanges = exchanges;
      await old?.stop();
      if (!exchanges.length) {
        this.info("Guild chat found no game guilds to listen to yet.");
        return;
      }
      // Dev note: Each guild gets its own sietch door; whispers still never get a key.
      this.guildConnection = new GameChatConnection(this.config, (key, body, properties) => this.receiveGuildChat(key, body, properties), this.warn, this.info, { kind: "intercept", exchanges });
      this.guildConnection.start();
      this.info(`Guild chat listens in ${exchanges.length} guild chat(s)${this.guildChannels ? " for the AI and guild chat channels" : " for AI questions"}.`);
    })().finally(() => { this.guildRefresh = undefined; });
    return this.guildRefresh;
  }

  /**
   * A guild chat copy from chat.intercept. "Arrakis …" questions go to the game chat AI, and with guild chat channels
   * (#81) the line is relayed to that guild's private Discord channel. Without a channel nothing is relayed or kept.
   */
  public async receiveGuildChat(routingKey: string, body: Buffer, properties?: Partial<MessageProperties>): Promise<void> {
    this.noteChannelType("chat.intercept", routingKey, body);
    const chat = decodeGuildChat(body, properties);
    if (!chat || chat.sender === this.config.username || chat.funcomId === this.config.funcomId) return;
    const place: GameChatPlace = { kind: "guild", exchange: guildChatExchange(chat.guildId), guildId: chat.guildId };
    // Dev note: Acknowledge the copy right away; the answer takes its own caravan.
    this.assistant?.consider(place, { id: chat.id, sender: chat.funcomId ?? chat.sender, text: chat.text })?.catch(() => this.warn("Game chat AI failed to answer a guild chat question."));
    const route = this.guildChannels?.routeForGameGuild(chat.guildId);
    if (!route || !this.client.guilds.cache.has(route.guildId)) return;
    // The speaker is the broker-authenticated sender, named like proximity chat.
    const name = chat.funcomId ? await this.resolvePlayerName(chat.funcomId).catch(() => chat.funcomId!) : undefined;
    const speaker = name && name !== chat.funcomId ? name : chat.displayName ?? chat.sender;
    await this.deliver([route], "Guild", `guild:${chat.guildId}`, { id: chat.id, sender: chat.funcomId ?? chat.sender, text: chat.text, channelType: "Guild" }, speaker);
  }

  /** The Discord channels this shard relays game chat into (map and proximity routes). */
  public channelIds(): string[] {
    const present = (route: { guildId: string }): boolean => this.client.guilds.cache.has(route.guildId);
    return [...new Set([...this.config.routes, ...(this.config.proximity?.routes ?? [])].filter(present).map((route) => route.channelId))];
  }

  /** Applies staff choices of which game chats each bridge channel carries (#114). Checked on every message. */
  public attachRelaySettings(filter: RelayFilter): void {
    this.relay = filter;
  }

  /**
   * What a Discord channel can carry given the configured routes, before staff choices (#114): map chat and
   * Discord-to-game for `CHAT_BRIDGE_ROUTES` channels, proximity chat for the proximity routes (or, without dedicated
   * proximity routes, for the map channels when the proximity relay is on).
   */
  public relayCapabilities(channelId: string): RelayCapabilities {
    const mapRoute = this.config.routes.some((route) => route.channelId === channelId);
    const proximity = this.config.proximity;
    const proximityRoute = proximity
      ? (proximity.routes.length ? proximity.routes.some((route) => route.channelId === channelId) : mapRoute)
      : false;
    return { map: mapRoute, proximity: proximityRoute, toGame: mapRoute };
  }

  /** Whether staff let this channel carry this kind of chat (#114). */
  private carries(channelId: string, kind: "map" | "proximity" | "toGame"): boolean {
    return this.relay?.allows(channelId, kind) ?? true;
  }

  /** Gives each player a remembered Dune icon of their own on relayed lines (needs webhooks). */
  public attachAvatars(avatars: ChatAvatars): void {
    this.avatars = avatars;
  }

  /** Relays each game guild's chat to its private Discord channel and back (#81). */
  public attachGuildChannels(channels: GuildChatChannels): void {
    this.guildChannels = channels;
  }

  /** Lets the game chat AI answer "Arrakis …" questions asked in bridged map chat. */
  /** With `guildChat`, it also listens to guild chat (through chat.intercept) for questions and answers there. */
  public attachAssistant(assistant: GameChatAssistant, guildChat?: GuildChatSource): void {
    this.assistant = assistant;
    this.guildSource = guildChat;
  }

  /**
   * The Discord server whose chatbot answers a question: for map chat the first of the map's routes on this
   * shard, for guild chat the first route on this shard.
   */
  public guildForPlace(place: GameChatPlace): { id: string; name: string } | undefined {
    const route = this.config.routes.find((entry) => (place.kind !== "map" || entry.map === place.map) && this.client.guilds.cache.has(entry.guildId));
    const guild = route ? this.client.guilds.cache.get(route.guildId) : undefined;
    return route ? { id: route.guildId, name: guild?.name ?? "Arrakis" } : undefined;
  }

  /** The distinct maps of the chat routes whose Discord server is on this shard, in route order. */
  public gameMaps(): string[] {
    return [...new Set(this.config.routes.filter((route) => this.client.guilds.cache.has(route.guildId)).map((route) => route.map))];
  }

  /** Posts a line from the bot itself in a map's or a guild's game chat. */
  public async sayInGame(place: GameChatPlace, text: string): Promise<void> {
    if (place.kind === "guild") {
      if (!this.guildConnection) throw new Error("Guild chat listener offline.");
      const encoded = encodeGuildChat(this.config.funcomId, text, this.config.displayName);
      await this.guildConnection.publishGuild(place.exchange, encoded.id, encoded.body);
      return;
    }
    if (!this.connection) throw new Error("Chat bridge offline.");
    const encoded = encodeMapChat(this.config.funcomId, text, this.config.displayName);
    await this.connection.publish(place.map, encoded.id, encoded.body);
  }

  /**
   * Shows a line the bot said in map chat in the map's Discord bridge channel(s), since its own game messages are
   * not relayed back. AI answers in guild chat are not mirrored, not even to a guild chat channel (#81).
   */
  public async mirrorToDiscord(place: GameChatPlace, speaker: string, text: string): Promise<void> {
    if (place.kind !== "map") return;
    const map = place.map;
    const routes = this.config.routes.filter((route) => route.map === map && this.client.guilds.cache.has(route.guildId) && this.carries(route.channelId, "map"));
    this.aiReplies += 1;
    const avatar = this.client.user?.displayAvatarURL({ extension: "png", size: 128 });
    await this.deliver(routes, mapChatLabel(map), map, { id: `bot-reply-${this.aiReplies}`, sender: speaker, text, channelType: "Map" }, speaker, avatar);
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    this.client.off(Events.MessageCreate, this.onMessage);
    if (this.guildTimer) clearInterval(this.guildTimer);
    this.guildTimer = undefined;
    await this.guildRefresh;
    await Promise.all([this.connection?.stop(), this.interceptConnection?.stop(), this.guildConnection?.stop()]);
    this.connection = undefined;
    this.interceptConnection = undefined;
    this.guildConnection = undefined;
    this.guildExchanges = [];
    this.stopping = false;
  }

  public async sendToGame(message: Message): Promise<void> {
    if (!message.guildId || message.author.bot || message.webhookId || message.system) return;
    const routes = this.config.routes.filter((entry) => entry.channelId === message.channelId && entry.guildId === message.guildId);
    if (!routes.length) return this.sendToGuildChat(message);
    // Staff turned Discord-to-game off for this channel (#114): it only shows game chat.
    if (!this.carries(message.channelId, "toGame")) return;
    const readable = readableForGame(message.content, discordLookups(message), {
      // Partial messages (and the tests' plain objects) may lack these collections.
      attachments: relayAttachments(message),
      stickers: [...(message.stickers?.values() ?? [])].map((sticker) => sticker.name),
    });
    if (!readable) {
      this.info(`Chat bridge skipped Discord message ${message.id}: no text content was available.`);
      return;
    }
    if (await this.heldBack(message, readable)) return;
    const owner = Boolean(this.ownerRoleId && message.member?.roles.cache.has(this.ownerRoleId));
    const text = formatDiscordRelay(message.member?.displayName ?? message.author.username, owner, readable);
    try {
      if (text.length > 2_000) throw new Error("Message too long.");
      if (!this.connection) throw new Error("Chat bridge offline.");
      const failedMaps: string[] = [];
      // Dev note: Prescience is unavailable, so each map gets an independent ID.
      // Dev note: Visit every route once; uncertain deliveries get no time-travel retries.
      for (const route of routes) {
        const encoded = encodeMapChat(this.config.funcomId, text, this.config.displayName);
        try {
          await this.connection.publish(route.map, encoded.id, encoded.body);
        } catch {
          failedMaps.push(route.map);
        }
      }
      if (failedMaps.length) {
        this.warn(`Chat bridge delivery unconfirmed for maps: ${failedMaps.join(", ")}.`);
        const destinations = failedMaps.map(mapChatLabel).join(", ");
        const summary = destinations.length > 1_600 ? destinations.slice(0, 1_599) + "…" : destinations;
        await message.reply({ content: `Delivery could not be confirmed for: ${summary}. Other mapped destinations may have received it. Messages are not automatically resent.`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => undefined);
      }
    } catch {
      this.warn("Discord chat relay failed or delivery is unconfirmed.");
      await message.reply({ content: "I couldn't confirm delivery to the game (the bridge may be offline/busy, or the message too long). Messages are not automatically resent.", allowedMentions: { parse: [], repliedUser: false } }).catch(() => undefined);
    }
  }

  /** Keeps blocked words and floods out of the game (#185, #218), and tells the sender once. */
  private async heldBack(message: Message, readable: string): Promise<boolean> {
    const verdict = this.guard.check(`${message.channelId}:${message.author.id}`, readable);
    if (verdict.allowed) return false;
    if (verdict.notice) await message.reply({ content: verdict.notice, allowedMentions: { parse: [], repliedUser: false } }).catch(() => undefined);
    return true;
  }

  /**
   * A message in a guild chat channel (#81) goes to that guild's game chat. Only members who hold the guild's role
   * (linked members of the guild) are relayed; anyone else who can see the channel, such as an administrator, is not.
   * Like map chat, a send is never retried and an unconfirmed one is reported in the channel.
   */
  private async sendToGuildChat(message: Message): Promise<void> {
    const route = this.guildChannels?.routeForChannel(message.channelId);
    if (!route || route.guildId !== message.guildId) return;
    if (!message.member?.roles.cache.has(route.roleId)) return;
    const readable = readableForGame(message.content, discordLookups(message), {
      attachments: relayAttachments(message),
      stickers: [...(message.stickers?.values() ?? [])].map((sticker) => sticker.name),
    });
    if (!readable || (await this.heldBack(message, readable))) return;
    const owner = Boolean(this.ownerRoleId && message.member.roles.cache.has(this.ownerRoleId));
    const text = formatDiscordRelay(message.member.displayName ?? message.author.username, owner, readable);
    try {
      if (text.length > 2_000) throw new Error("Message too long.");
      if (!this.guildConnection) throw new Error("Guild chat listener offline.");
      const encoded = encodeGuildChat(this.config.funcomId, text, this.config.displayName);
      await this.guildConnection.publishGuild(guildChatExchange(route.gameGuildId), encoded.id, encoded.body);
    } catch {
      this.warn("Discord guild chat relay failed or delivery is unconfirmed.");
      await message.reply({ content: "I couldn't confirm delivery to your guild's game chat (the bridge may be offline or still starting, or the message too long). Messages are not automatically resent.", allowedMentions: { parse: [], repliedUser: false } }).catch(() => undefined);
    }
  }

  /** Handles a message from the chat.map consumer: map chat, plus proximity chat when it is enabled. */
  public async sendToDiscord(map: string, body: Buffer): Promise<void> {
    this.noteChannelType("chat.map", map, body);
    const chat = decodeGameChat(body, Boolean(this.config.proximity));
    if (!chat || chat.sender === this.config.funcomId) return;
    if (isProximityChannelType(chat.channelType)) return this.sendProximity(map, chat);
    // Dev note: The question goes to Discord as usual; the answer follows when the oracle has spoken.
    this.assistant?.consider({ kind: "map", map }, chat)?.catch(() => this.warn("Game chat AI failed to answer a question."));
    const routes = this.config.routes.filter((route) => route.map === map && this.client.guilds.cache.has(route.guildId) && this.carries(route.channelId, "map"));
    await this.deliver(routes, mapChatLabel(map), map, chat);
  }

  /**
   * Handles a copy from the chat.intercept listener. RabbitMQ already filtered
   * it to chat.proximity; it is checked again here, and the speaker is the
   * broker-authenticated AMQP user, not a payload field.
   */
  public async sendInterceptToDiscord(routingKey: string, body: Buffer, properties?: Partial<MessageProperties>): Promise<void> {
    this.noteChannelType("chat.intercept", routingKey, body);
    if (!this.config.proximity) return;
    const chat = decodeProximityChat(body, properties);
    if (!chat || chat.sender === this.config.username || chat.funcomId === this.config.funcomId) return;
    const name = chat.funcomId ? await this.resolvePlayerName(chat.funcomId).catch(() => chat.funcomId!) : undefined;
    const speaker = name && name !== chat.funcomId ? name : chat.displayName ?? chat.sender;
    // Dev note: chat.proximity copies carry no trustworthy map, so the label stays plain.
    await this.sendProximity(undefined, chat, speaker);
  }

  private async sendProximity(map: string | undefined, chat: GameChatMessage, speaker?: string): Promise<void> {
    const proximity = this.config.proximity;
    if (!proximity) return;
    const present = (route: { guildId: string }): boolean => this.client.guilds.cache.has(route.guildId);
    const dedicated = proximity.routes.filter(present);
    const destinations = proximity.routes.length
      ? dedicated.filter((route) => !route.map || route.map === map)
      : this.config.routes.filter((route) => present(route) && (!map || route.map === map));
    const unique = [...new Map(destinations.filter((route) => this.carries(route.channelId, "proximity")).map((route) => [route.channelId, route])).values()];
    const label = map ? `${mapChatLabel(map)} · Proximity` : "Proximity";
    // Dev note: One dedupe scope for both feeds, so a message heard twice is told once.
    await this.deliver(unique, label, "proximity", chat, speaker);
  }

  private noteChannelType(source: string, key: string, body: Buffer): void {
    const type = peekChatChannelType(body);
    if (!type || this.typesSeen.size >= 50) return;
    const seenKey = `${source}:${type}`;
    if (this.typesSeen.has(seenKey)) return;
    this.typesSeen.add(seenKey);
    // Dev note: Name the kind of chat, never what was said in it.
    const where = MAP_KEY.test(key) ? ` (${mapChatLabel(key)})` : "";
    this.info(`Chat bridge first saw "${type}" chat on ${source}${where}.`);
  }

  private async deliver(routes: { guildId: string; channelId: string }[], label: string, scope: string, chat: GameChatMessage, speaker?: string, avatar?: string): Promise<void> {
    let playerName: string | undefined = speaker;
    let deliveryFailed = false;
    for (const route of routes) {
      const key = `${route.channelId}:${scope}:${chat.id}`;
      if (this.seen.has(key) || this.inFlight.has(key)) continue;
      this.inFlight.add(key);
      try {
        playerName ??= await this.resolvePlayerName(chat.sender).catch(() => chat.sender);
        const channel = await this.client.channels.fetch(route.channelId);
        if (!channel?.isSendable() || !("guildId" in channel) || channel.guildId !== route.guildId) throw new Error("Invalid chat destination.");
        // Dev note: Each speaker gets their own stillsuit: their name, their colour, grouped lines.
        const username = this.webhooks ? relayWebhookName(playerName, label) : undefined;
        avatar ??= username === undefined ? undefined : await this.avatars?.urlFor(playerKey(chat));
        const posted = username !== undefined && await this.webhooks!.send(channel, { content: relayWebhookText(chat.text), username, avatarURL: avatar ?? relayAvatarUrl(playerName) });
        // Dev note: The water discipline also applies to message length.
        if (!posted) await channel.send(plainMessage({ content: relayFallbackLine(playerName, label, chat.text), allowedMentions: { parse: [] } }));
        this.seen.add(key);
        if (this.seen.size > 5_000) this.seen.delete(this.seen.values().next().value!);
      } catch {
        deliveryFailed = true;
        this.warn(`Unable to relay game chat to Discord channel ${route.channelId}. Check channel access and send permissions.`);
      } finally {
        this.inFlight.delete(key);
      }
    }
    if (deliveryFailed) throw new Error("One or more Discord chat destinations failed.");
  }
}

/** The stable identity an icon is remembered under: the Funcom ID when the message carries one, else the sender. */
/**
 * Names for the mentions in a Discord message, for `readableForGame` (#82). The message's own mention data comes
 * first (Discord sends the mentioned members with the message, so they resolve even when not cached), then the guild
 * caches. Nothing here fetches from Discord: a relay must never wait on extra API calls.
 */
function discordLookups(message: Message): ReadableLookups {
  return {
    member: (id) => message.mentions?.members?.get(id)?.displayName ?? message.guild?.members.cache.get(id)?.displayName ?? message.mentions?.users.get(id)?.displayName ?? message.client?.users.cache.get(id)?.displayName,
    channel: (id) => {
      const channel = message.guild?.channels.cache.get(id) ?? message.client?.channels.cache.get(id);
      return channel && "name" in channel && typeof channel.name === "string" ? channel.name : undefined;
    },
    role: (id) => message.mentions?.roles.get(id)?.name ?? message.guild?.roles.cache.get(id)?.name,
  };
}

function playerKey(chat: GameChatMessage & { funcomId?: string }): string {
  return chat.funcomId || chat.sender;
}
