---
description: What staff do day to day with the bot, in one place.
---

# Staff handbook

This page is the short version for new staff. Each section links to the full reference. Staff commands check your
role when you use them, and most replies are visible only to you.

## Going on duty

`/duty on` gives you the duty role and `/duty off` takes it back.

## Tickets

Members open tickets from the ticket panel. Each one is a private channel with a category, such as Technical Support
or Player Report.

1. Claim a ticket before you work on it. Other staff cannot close a ticket you have claimed until you release it.
2. `/tickets queue` shows what is waiting, `/tickets priority` changes a ticket's priority and `/tickets similar`
   finds earlier tickets like the one you are in.
3. Close the ticket when it is solved. The member gets the transcript by DM with a button to rate the support.

If the AI ticket helper is on, it answers first and hands over to staff when it is unsure or the member asks for a
person.

## Player reports

A report is a ticket with two staff buttons. **Combat log** shows the reported character's recorded PvP history.
**Record verdict** stores the outcome and an optional staff note; the reporter sees the outcome, never the note. A
verdict punishes nobody by itself, so apply any action with `/moderation`.

## Saved answers

`/answer send` posts a saved answer. `/answer list`, `/answer save` and `/answer remove` manage them. To teach the
chatbot an answer instead, use `/chat teach`.

## Moderation

| Task                                | Command                                                              |
| ----------------------------------- | -------------------------------------------------------------------- |
| Warn with points (1 to 10)          | `/moderation warn`                                                   |
| See or take back warnings           | `/moderation warnings`, `/moderation unwarn`                         |
| Time out, kick, ban, unban          | `/moderation timeout`, `kick`, `ban`, `unban`                        |
| Look up a case                      | `/moderation case`, `/moderation cases`                              |
| Attach or read evidence             | `/moderation evidence`                                               |
| Find deleted and edited messages    | `/moderation message-log`                                            |
| Stop a raid, then lift it           | `/moderation raid action:on`, then `action:off`                      |
| Schedule slow mode                  | `/moderation slowmode-schedule`                                      |
| Limit which sites a channel may link | `/moderation allowed-links`                                          |
| Remove recent messages              | `/moderation purge`                                                  |

Warning points expire (30 days by default) and can time a member out automatically when they reach a step. Bans made
with `/moderation ban` can be appealed when the appeal channel is set up; decide appeals from the card in that channel.

## Other staff tools

- `/temprole give` gives a role that removes itself later.
- `/maintenance` announces planned maintenance.
- `/spotlight` celebrates a member.

## More detail

- [Tickets, reports and moderation](features.md)
- [Staff roles](staff-roles.md)
- [Honeypot](honeypot.md)
- [Staff applications](staff-applications.md)
