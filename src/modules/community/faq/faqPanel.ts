import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { readRebootSchedule } from "../../world/reboots/rebootSchedule.js";
import { rebootTime } from "../../server/information/serverSettingsPanel.js";

const PANEL_MARKER = "# ❓・CRIMSON SKIES FAQ";
/** The FAQ grew past one Discord message (4,000 characters, 40 components), so parts 2 and 3 are their own posts. */
const PART_MARKERS = ["-# CRIMSON SKIES FAQ PART 2", "-# CRIMSON SKIES FAQ PART 3"] as const;
const PANEL_KEYS = ["faq", "faq-2", "faq-3"] as const;
const PANEL_IMAGE_NAME = "crimson-skies-faq.png";
const ACCENT_COLOR = PANEL_COLORS.accent;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Channels the FAQ links to that are set in the bot's settings rather than written here. */
interface FaqLinks {
  serverSettingsChannelId?: string;
  tradeRatesChannelId?: string;
}

/** Fixed Crimson Skies channels the FAQ has always linked to. */
const TRADE_RATES_CHANNEL = "1539748711486324756";
const SERVER_INFO_CHANNEL = "1539717593164947548";
const LINK_CHANNEL = "1540105536526356611";
const RULES_CHANNEL = "1538602111951175791";
const ROLES_CHANNEL = "1539717619584864398";
const TICKETS_CHANNEL = "1547327929086775376";

function section(title: string, body: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents((text) => text.setContent(`### ${title}`))
    .addTextDisplayComponents((text) => text.setContent(body));
}

/** The first section of parts 2 and 3 carries the small marker the bot finds its own post by. */
function markedSection(marker: string, title: string, body: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT_COLOR)
    .addTextDisplayComponents((text) => text.setContent(marker))
    .addTextDisplayComponents((text) => text.setContent(`### ${title}`))
    .addTextDisplayComponents((text) => text.setContent(body));
}

/** The FAQ as three messages. The chatbot reads the same sections (through `buildFaqPanel`), so keep answers here. */
function buildFaqMessages(links: FaqLinks = {}): ContainerBuilder[][] {
  const settings = links.serverSettingsChannelId ? `<#${links.serverSettingsChannelId}>` : "the server settings channel";
  const tradeRates = `<#${links.tradeRatesChannelId ?? TRADE_RATES_CHANNEL}>`;
  const schedule = readRebootSchedule();
  const wipeDay = schedule.wipeDay === null ? null : WEEKDAYS[schedule.wipeDay];

  const basics = [
    new ContainerBuilder()
      .setAccentColor(ACCENT_COLOR)
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies frequently asked questions banner")))
      .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
      .addTextDisplayComponents((text) => text.setContent("Welcome to **Crimson Skies — Dune: Awakening Community Server!** 🏜️\n\nWe are a **North American, self-hosted Dune: Awakening server** focused on community, exploration, progression, building, crafting, trading, and surviving Arrakis together.\n\n🌎 **Region:** North America\n⚔️ **Playstyle:** PvE + Deep Desert PvP\n🖥️ **Server:** Self-Hosted\n🎮 **Game:** Dune: Awakening")),

    section("🚪 HOW DO I GET STARTED?", `New to Crimson Skies? Start here:\n\n1️⃣ Visit <#1539717471852953610>\n2️⃣ Read <#${RULES_CHANNEL}>\n3️⃣ Pick your roles in <#${ROLES_CHANNEL}>\n4️⃣ See how to connect, our rates and PvP rules in ${settings}\n5️⃣ Add our player settings from <#${SERVER_INFO_CHANNEL}> (there is a one-click script)\n6️⃣ Link your game account in <#${LINK_CHANNEL}>\n\nOnce you're set up, you're ready to explore Arrakis!`),

    section("🛡️ IS CRIMSON SKIES PVP OR PVE?", `Both! Crimson Skies is **PvE, with PvP in the Deep Desert**.\n\nOutside the Deep Desert our focus is cooperative gameplay, exploration, progression, resource gathering, crafting, building, trading, and community activities. In the **Deep Desert** other players can attack you, so travel with your guild and stay alert.\n\nThe full PvP rules are in ${settings} and the server rules in <#${RULES_CHANNEL}>.`),

    section("🔁 WHEN DOES THE SERVER RESTART OR WIPE?", `The server reboots **every day at ${rebootTime(schedule)}**. ${wipeDay ? `The Deep Desert wipes with the **weekly Coriolis storm** and again at the **${wipeDay} reboot**` : "The Deep Desert wipes with the **weekly Coriolis storm**"}, so get your vehicles and loot out first.\n\nUse \`/storm\` for the next storm, and press the **Reboot alerts**, **Storm alerts** or **Spice alerts** button under those posts to get (or stop) pings.`),

    section("🔗 WHY SHOULD I LINK MY ACCOUNT?", `Linking in <#${LINK_CHANNEL}> connects your Discord to your character. It unlocks \`/base\` (your bases and upkeep DMs), \`/bank\`, \`/bounty\`, leaderboard prizes, achievement rewards, base imports and blueprint sharing, and the website's player features.`),

    section("⚙️ WHAT GAME SETTINGS DO I NEED?", `Our server changes some settings your game needs to know about. Add the \`Game.ini\` and \`Engine.ini\` lines from <#${SERVER_INFO_CHANNEL}>, or download the one-click script there. When they change, a **Player settings updated** post shows exactly which lines to add or remove.`),
  ];

  const playing = [
    markedSection(PART_MARKERS[0], "📚 WHERE CAN I FIND GAME HELP?", "Start with <#1539747775145582733>.\n\n**THE ARCHIVES** also includes:\n💡 <#1539747801661964288> — Game Tips\n🛠️ <#1539747859799212083> — Builds\n🔨 <#1539747930846662768> — Crafting\n⛏️ <#1539747975314542623> — Resources\n🌪️ <#1547655623561187518> — Coriolis Storms\n\nNeed more help? Ask in <#1532230917786177599>, or mention the bot with your question. `/dune` is a quick reference for vehicles, regions, storms, spice and water."),

    section("👥 LOOKING FOR A GROUP?", "Use <#1539718860297601125> to find players for **PvE, Deep Desert PvP, exploration, resource runs, progression, or general gameplay**.\n\nWe have **Sietch Voice, Deep Desert, PvE, LFG and AFK** voice channels. Join the join-to-create channel for a voice room of your own, and listen together in the music lounge."),

    section("💰 CAN I TRADE WITH OTHER PLAYERS?", `Yes! Our **SPICE MARKET** includes:\n\n💰 <#1539718497398161479> — Trading\n🏪 <#1539718535389904967> — Marketplace\n🔄 <#1539718563017785384> — Buy & Sell\n📦 <#1539718599759896666> — Resource Trading\n📊 ${tradeRates} — Live trade rates\n\n\`/market\` shows the lowest asking prices on the CHOAM Exchange and \`/market-history\` how a price moved. Clearly state what you're **buying, selling, or trading**.`),

    section("🏦 WHAT ARE THE PLAYER BANK AND BOUNTIES?", "The **player bank** keeps Solaris and items safe on the website. `/bank balance` shows it and `/bank withdraw` sends Solaris or an item to your character for your next login. Prizes and rewards are paid into it.\n\n`/bounty board` lists open bounties. `/bounty post` puts Solaris from your bank on a player, and `/bounty collect` pays out bounties you earned with a PvP kill."),

    section("🏰 ARE GUILDS ALLOWED?", "Absolutely!\n\nUse <#1539718924990681088> to recruit members or find a guild.\n\n**LANDSRAAD** also includes:\n🏛️ <#1539719190133477427> — Faction Talk\n⚖️ <#1539719223608348753> — Guild Politics\n🗺️ <#1539749090211008622> — Territory\n🤝 <#1539719270517317783> — Alliances\n\n`/factions` shows how many players are Atreides, Harkonnen or neutral. Keep guild interactions, diplomacy, and disagreements respectful."),

    section("🏆 ARE THERE LEADERBOARDS AND LEVELS?", "Yes! `/leaderboard` ranks Solaris, PvP, playtime, dungeon records, Processed Ice and base builders, with **weekly races** whose prizes go to the winners' banks. Guild wars standings show under PvP.\n\nChatting and voice time earn community XP: `/level rank` shows yours and `/achievements` your badges. Server boosters earn double XP, and achievements can pay Solaris into your bank."),
  ];

  const community = [
    markedSection(PART_MARKERS[1], "🎉 ARE THERE COMMUNITY EVENTS?", "Yes! Watch <#1539748867833200640> and <#1539717568678469723> for upcoming events, giveaways and important announcements. Sign up for events on the website; staff take attendance in voice, and attendance rewards are paid into your bank."),

    section("💡 HAVE A SUGGESTION?", "Post ideas and constructive feedback in <#1539758595363840091>. The bot sorts and summarises posts, points out similar ideas, and staff mark each post as planned, in progress or done. `/roadmap` shows what's planned."),

    section("🆘 NEED STAFF HELP?", `For server issues, account problems, or anything requiring staff assistance, open a ticket through <#${TICKETS_CHANNEL}>.\n\nTo report a player, use **Report a Player** there, or right-click the member → **Apps** → **Report player**. Please avoid public arguments or callouts, and include evidence in your report.`),

    section("🧰 WHAT ELSE CAN THE BOT DO?", "🔹 `/help` lists every command\n🔹 Mention the bot or use `/chat` to ask it anything about the server\n🔹 Right-click any message → **Apps** → **Translate** to read it in your language\n🔹 `/remind` pings you later\n🔹 `/changelog` shows what's new\n🔹 `/poker` opens a play-money Texas Hold'em table as a Discord Activity"),

    new ContainerBuilder()
      .setAccentColor(ACCENT_COLOR)
      .addTextDisplayComponents((text) => text.setContent("## 🌵 WELCOME TO CRIMSON SKIES"))
      .addTextDisplayComponents((text) => text.setContent("**Explore • Build • Trade • Survive**\n\nHelp your fellow travelers, respect the community, and enjoy your time on Arrakis.\n\n**The desert is unforgiving — your fellow players don't have to be.** 🏜️"))
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((text) => text.setContent("-# Crimson Skies • Dune: Awakening Community Server")),
  ];

  return [basics, playing, community];
}

/** Every FAQ section in order, across all three messages. */
function buildFaqPanel(links: FaqLinks = {}): ContainerBuilder[] {
  return buildFaqMessages(links).flat();
}

async function ensureFaqPanel(client: Client, channelId?: string | null, links: FaqLinks = {}): Promise<void> {
  if (!channelId) return;
  if (!client.user) throw new Error("Cannot create FAQ panel before the Discord client is ready.");
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable()) throw new Error(`FAQ panel channel ${channelId} is not a sendable channel.`);

  const banner = createPanelBanner({ artwork: "faq", filename: PANEL_IMAGE_NAME, title: "Crimson Skies", subtitle: "Community FAQ", detail: "Explore • Build • Trade • Survive" });
  const messages = buildFaqMessages(links);
  const markers = [PANEL_MARKER, ...PART_MARKERS];
  // Dev note: In order, so the first post (edited in place) stays above its new siblings. Like reading the Orange Catholic Bible: front to back.
  for (const [index, components] of messages.entries()) {
    const files = index === 0 ? [{ attachment: banner.attachment, name: PANEL_IMAGE_NAME, description: banner.description ?? undefined }] : [];
    await publishPersistentPanel(client, channel, PANEL_KEYS[index]!, {
      matches: (message) => containsText(message.components, markers[index]!),
      payload: { components, files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } },
    });
  }
}

export { buildFaqMessages, buildFaqPanel, ensureFaqPanel };
export type { FaqLinks };
