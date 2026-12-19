# Discord honeypot

The honeypot is a trap channel. Real members leave it alone because the warning tells them to; spam bots and hacked accounts post in every channel they can see, so whoever posts there is removed automatically, and Discord deletes what they posted elsewhere too. It is disabled until both honeypot channel IDs are configured. It needs no slash command.

## Setup

1. Create a text channel in the server selected by `GUILD_ID`. Put it near the top of the channel list (spam bots often post in the first channels they find) and give it a name that doesn't say "honeypot", such as `do-not-post` or `pls-dont-chat-here`, since some spam tools skip channels named honeypot. Members must be able to view it and send messages, or the trap can't catch anything. By default the bot renames it every 8 hours anyway (see `HONEYPOT_RENAME_HOURS` below), so the name you pick only lasts until the first rename.
2. Create a private staff log channel in the same server. Give the bot View Channel and Send Messages there.
3. Set `HONEYPOT_CHANNEL_ID` to the trap channel and `HONEYPOT_LOG_CHANNEL_ID` to the log channel.
4. Give the bot **Ban Members** and put its role above any roles members can give themselves (colour or ping roles), or it can't remove them. In the trap channel it needs View Channel, Send Messages, Read Message History and Manage Messages (Attach Files is optional, for the banner), plus Manage Channels to rotate the channel name.
5. Restart the bot. Test with `HONEYPOT_ACTION=log` and a spare non-staff account first, then pick the action you want and restart again.

## Actions

| `HONEYPOT_ACTION` | What happens |
|---|---|
| `softban` (default; `kick` also works) | Banned and unbanned at once: a kick that also makes Discord delete their messages from the last `HONEYPOT_DELETE_MINUTES` in every channel. They can rejoin once their account is safe. |
| `ban` | Banned, and their recent messages deleted the same way. The log entry has an **Unban** button. |
| `timeout` | Timed out for `HONEYPOT_TIMEOUT_MINUTES` (default 1440, 1 to 40320). An existing longer timeout is never shortened. The message is deleted. |
| `log` | The message is deleted and logged; nothing happens to the member. |

`HONEYPOT_DELETE_MINUTES` (default 60, 0 to 10080) is how far back Discord deletes their messages on softban/ban. With 0, only the trap message itself is deleted.

## Options

| Setting | Default | What it does |
|---|---|---|
| `HONEYPOT_DM` | `true` | DMs the member that they were caught, in which server, and how to secure an account that was likely hacked (change password, turn on two-factor authentication, sign out of other devices, scan for malware). It is sent before the action, because Discord won't let the bot DM someone who shares no server with it, and never holds the action up for more than 2 seconds. |
| `HONEYPOT_REINVITE_URL` | empty | A Discord invite link added to the DM on softbans, so a member whose account was hacked can come back. |
| `HONEYPOT_TIMEOUT_FIRST` | `false` | Times them out for an hour before a softban/ban. The timeout stays if they rejoin straight away. Needs Timeout Members. |
| `HONEYPOT_RENAME_HOURS` | `8` | Renames the trap channel every this many hours (0 to 168; 0 keeps the name you gave it) to a random name such as `🍯・spice-lounge`, so spam tools can't learn the channel by name. Renames happen at fixed times (every 8 hours from midnight UTC by default) and once at start if the current name is due. Only the name changes: the topic, permissions and position stay as you set them. Needs **Manage Channels** in the trap channel; without it the bot logs one warning and the channel keeps its name. |
| `HONEYPOT_FORWARD_MESSAGE` | `false` | Forwards what they posted to the log channel before it is deleted, so staff can see it. Needs Read Message History in the trap channel. |

## The warning and the counter

On startup the bot posts a warning in the trap channel: a banner, one line saying what posting there does in the configured action, and a note that staff are exempt and that anyone who posted by mistake should contact staff. Below it a counter button (**Kicks: 12**, **Bans: 3**, **Timeouts: 1** or **Caught: 5** in log mode) counts successful catches and updates within about 10 seconds of each one. Pressing it is safe for anyone and shows the full status privately: members caught, triggering messages, kicks, bans, timeouts, log-only catches and failed actions. With `DATABASE_URL` the counts live in PostgreSQL and survive restarts; without it they count since the last restart. With `DATABASE_URL`, startup and the owner's Refresh Panels control reuse the existing warning instead of posting a new one. Only the shard hosting the guild posts it.

## Log entries

Each catch is logged in the log channel. The entry names the member (as a mention that doesn't ping), says what was done, and shows their user ID, when their account was created and when they joined. Anything that went wrong is listed underneath, such as a DM that couldn't be delivered or a message that couldn't be deleted. Bans (and a softban whose unban step failed) get an **Unban** button: it works for 24 hours, for staff with Ban Members, and posts who unbanned them in the log. If the bot couldn't act, the entry says which permission to check.

## Who is exempt

The server owner, configured staff roles and members with Administrator, Manage Server, Ban Members, Kick Members or Timeout Members are never acted on. When one of them posts in the trap the log says so, and they get the member DM marked as a preview. Bots, webhooks and system messages (joins, boosts, pins) are ignored, but when a member runs another bot's slash command in the trap, the member who ran it is caught. Only the exact configured channel is watched, not threads. Do not reuse verification, music, chat bridge, ticket or command channels as the trap. Trap messages earn no XP and get no music or chatbot replies.

## Notes

The bot fetches the member's current roles before acting; if the membership can't be loaded, nothing is done and the log says so. Duplicate deliveries and simultaneous catches of the same member are suppressed. A statistics write failure is logged and never stops the action. If the log channel can't be reached, the catch still shows in the bot's own logs. Local tests use mocked Discord calls; check the permissions and actions in your own server before relying on it.
