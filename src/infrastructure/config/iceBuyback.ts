import { readWholeNumber, settingText } from "./values.js";

/** The bot's buyback of player Processed Ice listings on the in-game exchange. */
interface IceBuybackConfig {
  /** PostgreSQL connection string of the game database (not the bot's own `DATABASE_URL`). */
  databaseUrl: string;
  /** Highest asking price per unit, in Solari, the bot buys at. */
  maxUnitPrice: number;
}

/**
 * `ICE_BUYBACK_PRICE`: the most Solari per unit the bot pays; empty, `0` or `off` leaves the buyback off. It writes to
 * the game database, so it also needs `GAME_DATABASE_URL`.
 */
function loadIceBuybackConfig(env: NodeJS.ProcessEnv): IceBuybackConfig | undefined {
  const price = settingText(env.ICE_BUYBACK_PRICE);
  if (!price || price === "0" || price.toLowerCase() === "off") return undefined;
  const maxUnitPrice = readWholeNumber({ ICE_BUYBACK_PRICE: price }, "ICE_BUYBACK_PRICE", 0, 1, 1_000_000);
  const databaseUrl = settingText(env.GAME_DATABASE_URL);
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) throw new Error("ICE_BUYBACK_PRICE needs GAME_DATABASE_URL, a postgresql:// address of the game database.");
  return { databaseUrl, maxUnitPrice };
}

export { loadIceBuybackConfig };
export type { IceBuybackConfig };
