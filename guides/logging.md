# Log channels

The bot writes staff logs to Discord. Two settings are enough (`AUDIT_CHANNEL_ID` for records such as player linking and
bot control, `ACTIVITY_LOG_CHANNEL_ID` for what members do). Each kind of log can also have its own channel. An empty
setting keeps using the channel it used before.

| Setting | What it gets | When empty |
|---|---|---|
| `MOD_LOG_CHANNEL_ID` | Discord audit log entries (bans, kicks, timeouts, role and channel changes), player report verdicts, staff applications. Also the bans, kicks and timeouts the bot carries out for staff. | Activity or audit channel, as before; the bot's own actions are not listed |
| `BOT_LOG_CHANNEL_ID` | Commands, buttons, menus and forms, music controls, bot control, player linking, blueprint imports, game broadcasts | Activity or audit channel |
| `MEMBER_JOIN_LOG_CHANNEL_ID` | Members joining | Activity channel |
| `MEMBER_LEAVE_LOG_CHANNEL_ID` | Members leaving | Activity channel |
| `MAP_LOG_CHANNEL_ID` | Game server maps that start, load or stop (checked every minute) | Off |
| `MESSAGE_LOG_CHANNEL_ID` | Edited and deleted messages (needs `DATABASE_URL`) | Activity channel |
| `VOICE_LOG_CHANNEL_ID` | Members joining, moving between and leaving voice channels | Off |
| `AUTOMOD_LOG_CHANNEL_ID` | AutoMod blocks and timeouts, links removed by allowed-links rules | Activity or audit channel |
| `SYSTEM_LOG_CHANNEL_ID` | System backup restores | Audit channel |

The honeypot and crash reports keep their own settings (`HONEYPOT_LOG_CHANNEL_ID`, `CRASH_REPORT_CHANNEL_ID`).

The member join, member leave, map, message and voice channels can also be picked on the dashboard. The moderation, bot,
AutoMod and system channels take over records from the audit channel, so like it they are set only in the environment.
Restart the bot after changing a setting, and give it View Channel and Send Messages in each channel. The moderation log
needs View Audit Log. The map log needs the Console API key to have `maps:read`.

## Re-posting welcome and goodbye cards

If the welcome or goodbye channel was deleted, set `WELCOME_CHANNEL_ID` and `GOODBYE_CHANNEL_ID` to the new channels and
run `/bot restore-member-posts` (owner role). It first only counts what is missing; run it with `confirm: True` to post.
The cards are sent silently, ping nobody, and anyone already on a card is skipped.

- Current members are all recovered, with their real join date.
- People who left are recovered from the bot's own join and leave log cards, with their dates, if the channel holding
  those cards still exists.
- Otherwise they are recovered only if the bot stored a message or leveling XP for them, and the card says the leave
  date was not recorded.
- Someone who left without either cannot be recovered, and neither can bots.
