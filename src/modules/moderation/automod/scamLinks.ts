/**
 * The built-in list behind the "Known scam links" AutoMod rule (#55). Discord's own AutoMod checks every message
 * against it before the message is posted, so it works while the bot is offline too.
 *
 * Scam links in gaming communities follow a few patterns: a fake Nitro gift, or a look-alike Discord or Steam login
 * page that steals the account. Scam domains change daily, so the list matches the patterns rather than a fixed set of
 * domains. Each entry was picked so it never matches a real Discord or Steam address (`discord.com`, `discord.gg`,
 * `discord.gift`, `discordapp.com`, `steamcommunity.com`, `steampowered.com`) or ordinary chat; staff can add more
 * with `AUTOMOD_SCAM_LINK_WORDS`.
 */

/**
 * Misspelled Discord and Steam names and fake gift words, matched anywhere inside a word (`*` on both sides), so
 * `https://dlscord-app.com/gift` and `steamcommunlty.ru` are both caught.
 */
const SCAM_LINK_KEYWORDS: readonly string[] = Object.freeze([
  // Look-alike Discord names: a swapped, doubled or replaced letter.
  "dlscord", "d1scord", "disc0rd", "discrod", "dicsord", "dissord", "discordd", "diiscord", "discorrd", "dscord",
  // Fake Nitro gifts. The real gift domain, discord.gift, has a dot and is not matched.
  "discord-gift", "discordgift", "discord-nitro", "discordnitro", "nitro-gift", "free-nitro", "nitro-free",
  // Look-alike Steam community and store names.
  "steamcommunlty", "steamcommunitty", "steamcomminuty", "steamcommnuity", "steamcomunity", "stearncommunity",
  "steamcornmunity", "steancommunity", "steamcommunyti", "steampowerd", "stearnpowered", "steamcommunity-",
].map((word) => `*${word}*`));

/**
 * Rust regex patterns (Discord allows 10, 260 characters each). The first catches a Discord or Steam name on a cheap
 * top-level domain that these companies never use; the second catches the "free Nitro, claim here" bait with a link.
 */
const SCAM_LINK_PATTERNS: readonly string[] = Object.freeze([
  String.raw`(?i)\b(discord|steam)[a-z0-9-]*\.(ru|xyz|click|top|icu|cfd|sbs|shop|online|site|fun|pw|tk|ml|ga|gq|cf)\b`,
  String.raw`(?i)\b(free|claim)\s+(discord\s+)?nitro\b.{0,60}https?://`,
]);

export { SCAM_LINK_KEYWORDS, SCAM_LINK_PATTERNS };
