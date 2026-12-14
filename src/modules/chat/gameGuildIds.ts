import type { DuneApi } from "../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../shared/validation/isRecord.js";

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/** Every game guild ID the Console lists, the same IDs the game uses in `chat.guild.<id>`. */
export async function listGameGuildIds(api: Pick<DuneApi, "call">): Promise<string[]> {
  const ids = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await api.call("GET", "/api/guilds", { query: { page, pageSize: PAGE_SIZE }, cacheTtlMs: 60_000 });
    const rows = guildRows(result);
    if (!rows) throw new Error("Invalid guild list.");
    for (const row of rows.slice(0, PAGE_SIZE)) {
      const id = isRecord(row) ? row.guild_id ?? row.guildId ?? row.id : undefined;
      if ((typeof id === "string" || typeof id === "number") && /^[A-Za-z0-9_-]{1,64}$/.test(String(id))) ids.add(String(id));
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return [...ids];
}

function guildRows(result: unknown): unknown[] | null {
  if (Array.isArray(result)) return result;
  if (!isRecord(result)) return null;
  for (const key of ["rows", "guilds", "data", "results"]) {
    const value = result[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}
