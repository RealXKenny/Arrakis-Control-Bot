/**
 * True when a line with this key should be printed: the first time, and again once `quietMs` has passed. Several
 * connections or a poll that keeps failing then say something once instead of on every attempt.
 */
function quietRepeats(quietMs: number, now: () => number = Date.now): (key: string) => boolean {
  const printed = new Map<string, number>();
  return (key) => {
    const time = now();
    const last = printed.get(key);
    if (last !== undefined && time - last < quietMs) return false;
    if (printed.size >= 200) printed.clear();
    printed.set(key, time);
    return true;
  };
}

export { quietRepeats };
