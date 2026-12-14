import { StaffRolesUnsupportedError, type DashboardStaffRoles } from "../../infrastructure/http/dashboard/DashboardStaffRolesClient.js";

type DashboardTier = keyof DashboardStaffRoles;

interface BotStaffTier {
  /** The bot's environment key for this tier's single role ID. */
  key: string;
  label: string;
  /** The dashboard tier the guide maps it to; null when dashboard access is optional (trial staff). */
  expected: DashboardTier | null;
}

/** The bot's six staff tiers, highest first, and the dashboard tier each maps to (see guides/staff-roles.md). */
export const BOT_STAFF_TIERS: readonly BotStaffTier[] = [
  { key: "OWNER_ROLE_ID", label: "Owner", expected: "owner" },
  { key: "HEAD_ADMINISTRATOR_ROLE_ID", label: "Head administrator", expected: "administrator" },
  { key: "ADMINISTRATOR_ROLE_ID", label: "Administrator", expected: "administrator" },
  { key: "SENIOR_MODERATOR_ROLE_ID", label: "Senior moderator", expected: "moderator" },
  { key: "MODERATOR_ROLE_ID", label: "Moderator", expected: "moderator" },
  { key: "TRIAL_STAFF_ROLE_ID", label: "Trial staff", expected: null },
];

export const DASHBOARD_TIER_KEYS: Readonly<Record<DashboardTier, string>> = {
  owner: "OWNER_DISCORD_ROLE_IDS",
  administrator: "ADMINISTRATOR_DISCORD_ROLE_IDS",
  moderator: "MODERATOR_DISCORD_ROLE_IDS",
};

const TIER_ORDER: readonly DashboardTier[] = ["owner", "administrator", "moderator"];
const SNOWFLAKE = /^\d{15,25}$/;

export interface StaffRoleFinding {
  key: string;
  label: string;
  expected: DashboardTier;
  /** The highest dashboard tier the role is listed in, or null when it gives no dashboard access. */
  actual: DashboardTier | null;
}

/**
 * Compares the bot's staff role IDs with the dashboard's tier lists. Reports each mapped bot tier whose role is in no
 * dashboard list (unmapped) or in a different one than the guide suggests. Unset or placeholder role IDs and trial staff
 * are skipped. Pure, so it is easy to test.
 */
export function compareStaffRoles(env: Readonly<Record<string, string | undefined>>, dashboard: DashboardStaffRoles): StaffRoleFinding[] {
  return BOT_STAFF_TIERS.flatMap((tier): StaffRoleFinding[] => {
    const roleId = env[tier.key]?.trim();
    if (!tier.expected || !roleId || !SNOWFLAKE.test(roleId)) return [];
    const actual = TIER_ORDER.find((name) => dashboard[name].includes(roleId)) ?? null;
    return actual === tier.expected ? [] : [{ key: tier.key, label: tier.label, expected: tier.expected, actual }];
  });
}

export function describeFinding(finding: StaffRoleFinding): string {
  const target = DASHBOARD_TIER_KEYS[finding.expected];
  return finding.actual === null
    ? `${finding.key} (${finding.label}) gives no dashboard access; add it to ${target} on the dashboard.`
    : `${finding.key} (${finding.label}) is in the dashboard's ${DASHBOARD_TIER_KEYS[finding.actual]}; the guide puts it in ${target}.`;
}

interface StaffRoleCheckOptions {
  load(): Promise<DashboardStaffRoles>;
  env: Readonly<Record<string, string | undefined>>;
  warn(message: string): void;
  info(message: string): void;
  debug(message: string): void;
}

/**
 * One startup check, never repeated and never fatal: unmapped tiers are a warning, a different tier than the guide
 * suggests is informational (it can be on purpose), and a dashboard that can't be read is logged at debug level.
 */
export async function checkStaffRoleMapping(options: StaffRoleCheckOptions): Promise<StaffRoleFinding[] | null> {
  let dashboard: DashboardStaffRoles;
  try {
    dashboard = await options.load();
  } catch (error) {
    if (error instanceof StaffRolesUnsupportedError) options.debug(`${error.message}; staff role check skipped.`);
    else options.debug(`Staff role check skipped: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  const findings = compareStaffRoles(options.env, dashboard);
  const unmapped = findings.filter((finding) => finding.actual === null);
  const different = findings.filter((finding) => finding.actual !== null);
  if (unmapped.length > 0) {
    // Dev note: a moderator without a dashboard role is like a Fremen without a stillsuit: technically fine, briefly.
    options.warn(`Staff roles not mapped to the dashboard: ${unmapped.map(describeFinding).join(" ")} See guides/staff-roles.md.`);
  }
  for (const finding of different) options.info(describeFinding(finding));
  if (findings.length === 0) options.debug("Staff roles match the dashboard's tiers.");
  return findings;
}
