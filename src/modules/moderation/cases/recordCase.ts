import type { Client } from "discord.js";

import type { NewModerationCase } from "../../../infrastructure/database/moderation/ModerationCaseRepository.js";

/**
 * Saves a case for an action that already happened and returns the line staff see under it. A database problem never
 * turns a finished ban or kick into an error: the line then says that no number was given.
 */
async function caseLine(client: Client, entry: NewModerationCase): Promise<string | null> {
  const cases = client.moderationCases;
  if (!cases) return null;
  try {
    const saved = await cases.add(entry);
    return `Case #${saved.number}`;
  } catch {
    return "No case number: it could not be saved";
  }
}

export { caseLine };
