import { randomBytes } from "node:crypto";

type LeaderboardKind = "solaris" | "dungeons" | "playtime" | "pvp" | "ice" | "builders";

const LEADERBOARD_KINDS: readonly LeaderboardKind[] = ["solaris", "dungeons", "playtime", "pvp", "ice", "builders"];

function isLeaderboardKind(value: unknown): value is LeaderboardKind {
  return typeof value === "string" && (LEADERBOARD_KINDS as readonly string[]).includes(value);
}

interface LeaderboardSession {
  id: string;
  kind: LeaderboardKind;
  ownerId: string;
  requestedBy: string;
  page: number;
  totalPages: number;
  touchedAt: number;
  /** A character name to jump to on the first render (`/leaderboard … player:`); cleared once used. */
  find?: string;
}

const SESSION_TTL_MS = 15 * 60 * 1_000;
const MAX_SESSIONS = 500;
const sessions = new Map<string, LeaderboardSession>();

function sweepSessions(now = Date.now()): void {
  for (const [id, session] of sessions) {
    if (now - session.touchedAt > SESSION_TTL_MS) sessions.delete(id);
  }
}

function createLeaderboardSession(options: { ownerId: string; requestedBy: string; page?: number; kind?: LeaderboardKind; find?: string }): LeaderboardSession {
  sweepSessions();
  while (sessions.size >= MAX_SESSIONS) {
    const oldestId = sessions.keys().next().value;
    if (!oldestId) break;
    sessions.delete(oldestId);
  }

  const session: LeaderboardSession = {
    id: randomBytes(9).toString("base64url"),
    kind: options.kind ?? "solaris",
    ownerId: options.ownerId,
    requestedBy: options.requestedBy,
    page: Math.max(1, Math.floor(options.page ?? 1)),
    totalPages: 1,
    touchedAt: Date.now(),
    ...(options.find?.trim() ? { find: options.find.trim().slice(0, 40) } : {}),
  };

  sessions.set(session.id, session);
  return session;
}

function getLeaderboardSession(id: string): LeaderboardSession | null {
  const session = sessions.get(id);
  if (!session) return null;
  if (Date.now() - session.touchedAt > SESSION_TTL_MS) {
    sessions.delete(id);
    return null;
  }

  session.touchedAt = Date.now();
  // Dev note: The leaderboard remembers who is on top, and who asked to look.
  sessions.delete(id);
  sessions.set(id, session);
  return session;
}

export { LEADERBOARD_KINDS, createLeaderboardSession, getLeaderboardSession, isLeaderboardKind };
export type { LeaderboardKind, LeaderboardSession };
