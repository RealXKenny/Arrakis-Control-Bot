---
title: Reminders and storm alerts
tags: Reminders, Commands
updated: 2026-12-06
---
## `/remind`: never forget your generator again
- `/remind me in: what:` sets a reminder. `in` takes things like `10m`, `2h30m`, `1d` or `1 week` (1 minute up to 365 days); words like "in 2 hours" work too. Add `private:True` to get it as a **direct message** instead of a ping in the channel.
- `/remind list` shows your waiting reminders.
- `/remind cancel id:` cancels one (start typing to pick it). `/remind clear` cancels them all.
- When it goes off, press **Snooze 10 min** or **Snooze 1 h** to be reminded again.
- You can also just tell the bot: `@Arrakis Control remind me in 30m to refuel the thopter`.

Only you see the confirmations.

## The Coriolis storm
- `/storm` shows when the next Coriolis storm starts and ends, with live countdowns.
- {#STORM_CHANNEL_ID|The storm channel} has a panel that updates itself.
- Some servers show a countdown in a channel name at the top of the channel list, like "🌪️ Storm in 2d 4h".

## Storm alert pings
Press **Storm alerts** on the storm panel (or under `/storm`) to get the storm alert role. The bot pings that role in the storm channel before each storm starts (for example an hour before and again ten minutes before). Press it again to turn alerts off. You'll see **Turned on Coriolis storm alerts** or **Turned off Coriolis storm alerts**.

## Guild and event reminders
Guild leaders can turn on Discord reminders for guild operations on the dashboard, and members registered for a community event get a DM before it starts. These come from the bot too, so keep DMs from server members open if you want them.
