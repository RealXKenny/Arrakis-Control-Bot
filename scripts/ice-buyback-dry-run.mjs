/**
 * What the ice buyback would buy right now, without changing anything: every step runs and is then rolled back.
 * After `npm run build`: npm run ice:dry-run (reads ICE_BUYBACK_PRICE and GAME_DATABASE_URL from .env).
 */
import console from "node:console";
import process from "node:process";
import dotenv from "dotenv";
import { loadIceBuybackConfig } from "../dist/src/infrastructure/config/iceBuyback.js";
import { IceBuybackRepository } from "../dist/src/infrastructure/database/game/IceBuybackRepository.js";

dotenv.config({ quiet: true });
const config = loadIceBuybackConfig(process.env);
if (!config) {
  console.error("Set ICE_BUYBACK_PRICE and GAME_DATABASE_URL in .env first.");
  process.exit(1);
}
const repository = new IceBuybackRepository(config.databaseUrl);
try {
  const listings = await repository.buy(config.maxUnitPrice, { dryRun: true });
  console.log(`Dry run, nothing changed. ${listings.length} listing(s) at or under ${config.maxUnitPrice} Solari per ice.`);
  for (const sale of listings) console.log(`  listing ${sale.orderId}: ${sale.units} at ${sale.unitPrice}, seller ${sale.seller}`);
  if (!listings.length) console.log("List a small stack of Processed Ice in game and run this again to check the write permissions too.");
} catch (error) {
  console.error(`Dry run failed, nothing changed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await repository.close();
}
