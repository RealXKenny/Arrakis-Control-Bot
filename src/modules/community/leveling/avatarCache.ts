import { loadImage, type Image } from "canvas";

/**
 * Keeps downloaded avatars for the image cards (#99), so a leaderboard or repeated rank card doesn't fetch the same
 * picture again. A Discord avatar address changes when the picture does, so an entry never goes stale. A failed
 * download is not kept.
 */
const AVATAR_CACHE_LIMIT = 200;
const cache = new Map<string, Promise<Image>>();

function cachedAvatar(url: string, load: (source: string) => Promise<Image> = loadImage): Promise<Image> {
  const found = cache.get(url);
  if (found) {
    // Move to the end: the least recently used entry is dropped first.
    cache.delete(url);
    cache.set(url, found);
    return found;
  }
  const loading = load(url);
  cache.set(url, loading);
  loading.catch(() => cache.delete(url));
  if (cache.size > AVATAR_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return loading;
}

export { AVATAR_CACHE_LIMIT, cachedAvatar };
