import { readBoundedBody } from "../readBoundedBody.js";

/** Hosts Discord serves uploaded files from; any other URL is refused before a request is made. */
const DISCORD_CDN_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

/**
 * Downloads a file a member uploaded to Discord (a modal file upload or a message attachment): https on Discord's CDN
 * only, no redirects, a timeout, and never more than `maximumBytes` read, whatever Content-Length says.
 */
export async function downloadDiscordAttachment(value: string, maximumBytes: number, limitMessage: string, fetcher: typeof fetch = fetch): Promise<Buffer> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The uploaded file's link is invalid.");
  }
  if (url.protocol !== "https:" || !DISCORD_CDN_HOSTS.has(url.hostname.toLowerCase())) throw new Error("Uploaded files must be hosted by Discord.");

  const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Unable to download the uploaded file (HTTP ${response.status}).`);
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(limitMessage);
  }
  return readBoundedBody(response, maximumBytes, limitMessage);
}
