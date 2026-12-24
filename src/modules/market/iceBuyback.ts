import type { Client } from "discord.js";

import type { IceBuybackConfig } from "../../infrastructure/config/iceBuyback.js";
import type { IceBuybackStorage } from "../../infrastructure/database/game/IceBuybackRepository.js";

const SWEEP_INTERVAL_MS = 60_000;

interface IceBuybackLog { info(message: string): void; error(message: string, error?: unknown): void }

/**
 * Buys player Processed Ice listings on the in-game exchange once a minute, on shard 0 only, while `ICE_BUYBACK_PRICE`
 * is set. Sellers collect their Solari at the exchange in game.
 */
class IceBuybackService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;
  private connected = false;

  public constructor(
    private readonly client: Client,
    private readonly storage: IceBuybackStorage,
    private readonly config: IceBuybackConfig,
    private readonly log: IceBuybackLog,
  ) {}

  public start(): void {
    if (this.timer) return;
    if (this.client.shard && !this.client.shard.ids.includes(0)) return;
    const tick = (): void => { void this.run(); };
    tick();
    this.timer = setInterval(tick, SWEEP_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    void this.storage.close().catch(() => undefined);
  }

  /** One sweep. Returns how many listings were bought. */
  public async run(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const bought = await this.storage.buy(this.config.maxUnitPrice);
      // Once, and again after a failure: never the address or the login.
      if (!this.connected) this.log.info(`Connected to the Dune game database. Buying Processed Ice at up to ${this.config.maxUnitPrice} Solari each.`);
      this.connected = true;
      this.failures = 0;
      for (const sale of bought) this.log.info(`Bought ${sale.units} Processed Ice at ${sale.unitPrice} Solari each from seller ${sale.seller} (listing ${sale.orderId}).`);
      return bought.length;
    } catch (error: unknown) {
      this.failures += 1;
      this.connected = false;
      // Log the first failure and then every 30 minutes, not every minute.
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Ice buyback sweep failed; nothing was bought. Will retry.", error);
      return 0;
    } finally {
      this.busy = false;
    }
  }
}

export { IceBuybackService };
