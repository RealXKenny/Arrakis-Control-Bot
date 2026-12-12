# Game chat (chat.map) contract examples

The dashboard and the bot each bridge game chat over RabbitMQ with their own codec for the game's `chat.map` messages. These files are the shared examples both codecs are tested against. The same files live in both repositories and must stay byte-identical:

- Dashboard: `tests/fixtures/chat-map/`, checked by `tests/unit/chat/chat-map-contract.test.ts` against `src/features/chat/server/protocol.ts` and `src/features/chat/discord-relay.ts`.
- Bot: `tests/fixtures/chat-map/`, checked by `tests/modules/chat/chatMapContract.test.ts` against `src/modules/chat/gameChatProtocol.ts`.

## Files

- `map-chat.json`: `encode` examples give the arguments of `encodeMapChat` (Funcom ID, message, optional spoofed display name, message ID and time) and the exact `body` both encoders must write. `decode` examples give a `body`, whether proximity chat is allowed, and what `decodeGameChat` returns, or `null` when the message must be refused. `decoded` lists the fields either decoder may return (`channelType` is the bot's, `displayName` and `timestamp` the dashboard's); each test compares the fields its decoder has.
- `discord-relay.json`: the line the bot writes into game chat for a Discord message (`text`, from the Discord display name `author`, whether the member holds the Owner role, and the message `content`) and what the dashboard reads back from it (`parsed`) when the line comes from `botFuncomId`. The first `": "` ends the name, so the bot writes a colon in a name without the whitespace after it.

Every ID and name is synthetic.

## Changing the contract

1. Change the example here, in the dashboard, and make the dashboard test pass.
2. Copy the whole folder to the bot's `tests/fixtures/chat-map/` unchanged and make the bot test pass.
3. Keep both sides able to read what older versions of the other side write.

To compare the two copies, run either repository's contract test with the other checkout's path set: `ARRAKIS_BOT_DIR=../Arrakis-Control-Bot npm test -- tests/unit/chat/chat-map-contract.test.ts` in the dashboard, or `ARRAKIS_DASHBOARD_DIR=../Arrakis-Control-Dashboard npm test -- tests/modules/chat/chatMapContract.test.ts` in the bot. Without the variable the comparison is skipped.
