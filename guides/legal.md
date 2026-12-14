# Terms of Service and Privacy Policy

Arrakis Control's Terms of Service and Privacy Policy cover both the bot and the dashboard. The dashboard serves them as public pages (no sign-in needed), from dashboard 2.0.40:

| Document         | Address                         |
| ---------------- | ------------------------------- |
| Terms of Service | `<DASHBOARD_URL>/terms`         |
| Privacy Policy   | `<DASHBOARD_URL>/privacy-policy` |

The text is kept in the dashboard repository (`src/features/legal/documents.ts`, see its `docs/features/legal-pages.md`).

## Show them on the bot's Discord listing

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and pick the bot's application.
2. Under **General Information**, set **Terms of Service URL** and **Privacy Policy URL** to the two addresses above.
3. Save. Discord shows both links on the bot's profile and in its app directory listing.

## In Discord

With `DASHBOARD_URL` set, `/info` shows both links in its **Legal** section. Without it the section is left out.

## Keep them true

The privacy policy describes what the bot stores (the message log, learned chatbot answers and rapport, levels, tickets, applications, reports, reminders, giveaways, suggestions, voice and music settings, self-assigned roles, language preference and spam trap records) and what it sends elsewhere (web look-ups for the chatbot, weather, music sources). When a bot change starts storing or sending personal data in a new way, or changes how long something is kept, update the dashboard's `documents.ts` in the same release.
