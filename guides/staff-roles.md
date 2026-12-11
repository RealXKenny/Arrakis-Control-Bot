# Staff roles across the bot and the dashboard

The bot and the dashboard each decide staff access from Discord roles, but they count tiers differently. The bot has
six tiers with one role each. The dashboard has three tiers, each with a list of up to 20 roles. Nothing copies one into
the other, so set both by hand with the table below.

## The mapping

| Bot tier (one role ID)                            | Dashboard tier     | Add the role ID to (dashboard)         |
| ------------------------------------------------- | ------------------ | -------------------------------------- |
| Owner (`OWNER_ROLE_ID`)                           | Owner              | `OWNER_DISCORD_ROLE_IDS`               |
| Head administrator (`HEAD_ADMINISTRATOR_ROLE_ID`) | Administrator      | `ADMINISTRATOR_DISCORD_ROLE_IDS`       |
| Administrator (`ADMINISTRATOR_ROLE_ID`)           | Administrator      | `ADMINISTRATOR_DISCORD_ROLE_IDS`       |
| Senior moderator (`SENIOR_MODERATOR_ROLE_ID`)     | Moderator          | `MODERATOR_DISCORD_ROLE_IDS`           |
| Moderator (`MODERATOR_ROLE_ID`)                   | Moderator          | `MODERATOR_DISCORD_ROLE_IDS`           |
| Trial staff (`TRIAL_STAFF_ROLE_ID`)               | None, or Moderator | Optional: `MODERATOR_DISCORD_ROLE_IDS` |

Why this way round:

- A dashboard tier includes every lower one, and moderators can time out and sign out members. Trial staff are on
  probation, so they get no dashboard access by default. Add their role to `MODERATOR_DISCORD_ROLE_IDS` only if you
  trust them with that.
- The dashboard has no head administrator or senior moderator. Both fold into the tier below the owner they belong to,
  so a head administrator and an administrator see the same `/admin` tools.
- The dashboard can also name owners by Discord **user** ID (`OWNER_DISCORD_USER_IDS`) and give moderator or
  administrator access through an owner grant on `/owner/staff`. Those are per person and the bot never sees them.
- Event reviewer (`EVENT_REVIEWER_DISCORD_ROLE_IDS`) and backup viewer (`BACKUP_VIEWER_DISCORD_ROLE_IDS`) are separate
  dashboard roles with no bot equivalent.

## Example

With these bot settings:

```dotenv
OWNER_ROLE_ID=111111111111111111
HEAD_ADMINISTRATOR_ROLE_ID=222222222222222222
ADMINISTRATOR_ROLE_ID=333333333333333333
SENIOR_MODERATOR_ROLE_ID=444444444444444444
MODERATOR_ROLE_ID=555555555555555555
TRIAL_STAFF_ROLE_ID=666666666666666666
```

set the dashboard to:

```dotenv
OWNER_DISCORD_ROLE_IDS=111111111111111111
ADMINISTRATOR_DISCORD_ROLE_IDS=222222222222222222,333333333333333333
MODERATOR_DISCORD_ROLE_IDS=444444444444444444,555555555555555555
```

The dashboard lists also accept extra roles the bot does not know, such as a second moderator role.

## The startup check

When the bot has `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, shard 0 reads the dashboard's lists once at start from
`GET /api/v1/bot/staff-roles` (same bot token, role IDs only, never user IDs or grants) and compares them with the
table above:

- A bot tier whose role is in no dashboard list logs one `CONFIG` **warning** naming the setting to add it to.
- A role in a different list than the table (for example a senior moderator role in `ADMINISTRATOR_DISCORD_ROLE_IDS`)
  logs an **info** line, since that can be on purpose.
- Trial staff, unset roles and placeholder values are not checked.
- An older dashboard without the route, or one that cannot be reached, is logged at debug level only. The check never
  stops the bot and never changes a role.

Restart the bot after changing either side to see the result.

See the dashboard's staff backends guide (`docs/administration/staff.md` in the dashboard repository) for what each dashboard tier can do.
