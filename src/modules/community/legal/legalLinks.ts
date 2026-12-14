/**
 * The Arrakis Control Terms of Service and Privacy Policy are served by the dashboard (`/terms` and
 * `/privacy-policy`, public pages). The same two addresses belong in the Discord Developer Portal listing.
 */
export interface LegalLinks {
  readonly terms: string;
  readonly privacy: string;
}

/** Both page addresses for an HTTPS dashboard origin; null without one, so callers can leave the links out. */
export function legalLinks(dashboardUrl: string | undefined): LegalLinks | null {
  const origin = dashboardUrl?.trim();
  if (!origin) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password) return null;
  return { terms: new URL("/terms", base).href, privacy: new URL("/privacy-policy", base).href };
}

/** One Markdown line with both links, for cards and help text. */
export function legalLinksLine(links: LegalLinks): string {
  return `[Terms of Service](<${links.terms}>) • [Privacy Policy](<${links.privacy}>)`;
}
