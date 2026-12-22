import type { Pool } from "pg";

/** Longest piece of a statement written to the log. */
const MAX_SQL = 200;

/**
 * Reports a pool's slow queries (#189). Only the statement text is reported, never its values, which can hold member
 * data. Queries inside a transaction use their own connection and are not timed.
 */
function watchSlowQueries(pool: Pool, thresholdMs: number, report: (milliseconds: number, sql: string) => void, now: () => number = Date.now): void {
  if (thresholdMs <= 0) return;
  const run = pool.query.bind(pool) as (...args: unknown[]) => unknown;
  pool.query = ((...args: unknown[]) => {
    const started = now();
    const result = run(...args);
    if (!(result instanceof Promise)) return result;
    return result.finally(() => {
      const took = now() - started;
      if (took < thresholdMs) return;
      const first = args[0];
      const text = typeof first === "string" ? first : String((first as { text?: unknown } | undefined)?.text ?? "");
      report(took, text.replace(/\s+/g, " ").trim().slice(0, MAX_SQL));
    });
  }) as Pool["query"];
}

export { watchSlowQueries };
