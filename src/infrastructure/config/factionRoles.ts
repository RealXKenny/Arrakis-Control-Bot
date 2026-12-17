/**
 * Faction roles (#71): an Atreides or Harkonnen role for linked members, from their faction reputation
 * (`FACTION_ROLES`, off by default). See `modules/community/faction-roles/`.
 */
export type FactionRolesMode = "off" | "on" | "remove";

export interface FactionRolesConfig {
  /** on: keep faction roles in step; remove: delete both roles the feature made, then stop; off: never run. */
  mode: FactionRolesMode;
  /** Minutes between passes. Reputation moves slowly, so the default is 10. */
  refreshMinutes: number;
}

const clean = (value: string | undefined): string => value?.trim() ?? "";

export function loadFactionRolesConfig(env: NodeJS.ProcessEnv = process.env): FactionRolesConfig {
  const modeText = clean(env.FACTION_ROLES).toLowerCase();
  let mode: FactionRolesMode = "off";
  if (["true", "1", "yes", "on"].includes(modeText)) mode = "on";
  else if (modeText === "remove") mode = "remove";
  else if (modeText && !["false", "0", "no", "off"].includes(modeText)) throw new Error("FACTION_ROLES must be on, off or remove.");
  const minutesText = clean(env.FACTION_ROLES_REFRESH_MINUTES);
  const minutes = minutesText ? Number(minutesText) : 10;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 60) throw new Error("FACTION_ROLES_REFRESH_MINUTES must be a whole number from 5 to 60.");
  return { mode, refreshMinutes: minutes };
}
