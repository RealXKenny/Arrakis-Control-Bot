/**
 * Allowed links per channel (#108, April 2027 roadmap): pure parts.
 *
 * Staff list the websites that may be linked in a channel. A link is allowed when its host is a listed domain or a
 * subdomain of one ("youtube.com" allows "www.youtube.com" and "m.youtube.com", never "notyoutube.com"). Discord's
 * own domains are always allowed, so message links, stickers and re-shared attachments keep working; invite links are
 * left to the AutoMod invite rule (#55).
 */

/** Discord's own hosts: message links, CDN attachments and media. Invites (discord.gg) are not on this list. */
const ALWAYS_ALLOWED: readonly string[] = Object.freeze(["discord.com", "discordapp.com", "discordapp.net"]);
/** At most this many domains per channel, so the list stays readable in one reply. */
const MAX_DOMAINS = 25;

/**
 * Links in a message as lowercase hosts. Finds `http://` and `https://` URLs, including ones wrapped in `<...>` to
 * suppress the embed and Markdown links `[text](url)`. Bare text such as "example.com" without a scheme is not a
 * link in Discord either (it is not clickable), so it is ignored.
 */
function linkHosts(content: string): string[] {
  const hosts = new Set<string>();
  for (const match of content.matchAll(/https?:\/\/([^\s/?#<>()[\]"'`|]+)/gi)) {
    const authority = match[1]!;
    // Drop credentials ("user@host") and the port; keep the host only.
    const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "").replace(/\.$/, "").toLowerCase();
    if (host) hosts.add(host);
  }
  return [...hosts];
}

/**
 * A domain as staff typed it, made comparable: lowercase, without a scheme, "www.", a path or a trailing dot. Null
 * for anything that is not a host name with a dot (such as "youtube" or "http://").
 */
function normalizeDomain(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "").replace(/^www\./, "");
  if (host.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  return host;
}

/**
 * A comma- or space-separated list of domains. Resolves the unique domains in order, or the first entry that is not a
 * domain. An empty list is valid and means "no links except Discord's own".
 */
function parseDomainList(input: string): { domains: string[] } | { invalid: string } {
  const domains: string[] = [];
  for (const entry of input.split(/[\s,]+/).filter(Boolean)) {
    const domain = normalizeDomain(entry);
    if (!domain) return { invalid: entry.slice(0, 100) };
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length > MAX_DOMAINS) return { invalid: `more than ${MAX_DOMAINS} domains` };
  return { domains };
}

/** True when the host is one of the domains or a subdomain of one. */
function hostAllowed(host: string, domains: readonly string[]): boolean {
  return [...ALWAYS_ALLOWED, ...domains].some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** The hosts in the message that the channel does not allow, in the order they appear. */
function blockedHosts(content: string, domains: readonly string[]): string[] {
  return linkHosts(content).filter((host) => !hostAllowed(host, domains));
}

export { ALWAYS_ALLOWED, MAX_DOMAINS, blockedHosts, hostAllowed, linkHosts, normalizeDomain, parseDomainList };
