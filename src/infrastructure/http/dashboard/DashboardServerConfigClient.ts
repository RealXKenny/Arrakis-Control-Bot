import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the server's live settings from the dashboard (`GET /api/v1/bot/server-config`, Bearer `DASHBOARD_API_TOKEN`):
 * the same reading as the dashboard's Server config page, taken from the RedBlink Console's settings editor with
 * passwords, tokens, addresses and ports already removed. The server info panel builds its settings from it.
 */
export interface LiveServerSetting { id: string; label: string; category: string; value: string; defaultValue: string; changed: boolean }

export interface LiveServerConfig {
  /** UserEngine.ini settings (sandworms, storms, multipliers…); null when the dashboard could not read them. */
  server: LiveServerSetting[] | null;
  /** UserGame.ini settings (building, durability, PvP…); null when the dashboard could not read them. */
  gameplay: LiveServerSetting[] | null;
  /** The `Game.ini` / `Engine.ini` lines players need, as the Console generates them. */
  clientGame: string | null;
  clientEngine: string | null;
  fetchedAt: number;
}

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_SETTINGS = 400;
const MAX_TEXT = 240;
const MAX_INI = 16 * 1024;
const CACHE_MS = 60_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, limit = MAX_TEXT): string | null => typeof value === "string" && value.length <= limit ? value : null;

function settings(value: unknown): LiveServerSetting[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value)) throw new Error("Invalid dashboard server settings");
  return value.slice(0, MAX_SETTINGS).flatMap((entry): LiveServerSetting[] => {
    if (!record(entry)) return [];
    const id = text(entry.id, 80);
    const setting = { label: text(entry.label, 120), category: text(entry.category, 80), value: text(entry.value), defaultValue: text(entry.defaultValue) };
    if (!id || !/^[a-z0-9_]+$/i.test(id) || setting.label === null || setting.category === null || setting.value === null || setting.defaultValue === null) return [];
    return [{ id, label: setting.label || id, category: setting.category, value: setting.value, defaultValue: setting.defaultValue, changed: entry.changed === true }];
  });
}

export function parseServerConfig(value: unknown, now = Date.now()): LiveServerConfig {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard server config response");
  const fetched = typeof value.fetchedAt === "string" ? Date.parse(value.fetchedAt) : Number.NaN;
  return {
    server: settings(value.server),
    gameplay: settings(value.gameplay),
    clientGame: text(value.clientGame, MAX_INI),
    clientEngine: text(value.clientEngine, MAX_INI),
    fetchedAt: Number.isFinite(fetched) ? fetched : now,
  };
}

/**
 * One-minute cache (the dashboard itself reads the Console at most every two minutes). When the dashboard can't be
 * reached the last good reading is used, so a short outage never makes the panel fall back to older settings.
 */
export class DashboardServerConfigClient {
  private cached?: { config: LiveServerConfig; readAt: number };
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/server-config", base);
  }

  public async getServerConfig(): Promise<LiveServerConfig> {
    if (this.cached && this.now() - this.cached.readAt < CACHE_MS) return this.cached.config;
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, {
        signal: AbortSignal.timeout(30_000),
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      }, async (response) => {
        if (!response.ok) throw new Error(`Dashboard server settings unavailable (HTTP ${response.status})`);
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard server settings response too large");
        const config = parseServerConfig(JSON.parse(body.toString("utf8")), this.now());
        this.cached = { config, readAt: this.now() };
        return config;
      });
    } catch (error) {
      if (this.cached) return this.cached.config;
      throw error;
    }
  }
}
