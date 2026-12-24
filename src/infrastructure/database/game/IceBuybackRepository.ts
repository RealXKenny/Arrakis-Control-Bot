import { Pool } from "pg";

/** One listing the bot bought. `seller` is the game's actor id. */
interface IcePurchase {
  orderId: string;
  seller: string;
  units: number;
  unitPrice: number;
}

interface IceBuybackStorage {
  buy(maxUnitPrice: number): Promise<IcePurchase[]>;
  close(): Promise<void>;
}

const TEMPLATE_ID = "ProcessedIce";
/** Completion type the game shows as "Take Solari" to the seller. */
const SOLD_COMPLETION = 4;
/** An expiry the game server never purges, so an uncollected payment is not lost. */
const NEVER_EXPIRES = 999_999_999;
const MAX_PER_SWEEP = 100;

/**
 * Player listings at or under the price, cheapest first, locked until the sweep commits so nobody else (the game or a
 * second sweep) can take them in between. A stack's size can be stale on the item row, so the larger figure counts.
 */
const CLAIM_SQL = `
SELECT o.id, o.exchange_id, o.access_point_id, o.owner_id, o.item_price, o.item_id,
       GREATEST(COALESCE(i.stack_size, 0), COALESCE(s.initial_stack_size, 0)) AS units
FROM dune.dune_exchange_orders o
JOIN dune.dune_exchange_sell_orders s ON s.order_id = o.id
LEFT JOIN dune.items i ON i.id = o.item_id
WHERE o.template_id = $1
  AND COALESCE(o.is_npc_order, FALSE) = FALSE
  AND o.item_price > 0 AND o.item_price <= $2
  AND GREATEST(COALESCE(i.stack_size, 0), COALESCE(s.initial_stack_size, 0)) > 0
ORDER BY o.item_price, o.id
LIMIT ${MAX_PER_SWEEP}
FOR UPDATE OF o, s SKIP LOCKED`;

interface ListingRow {
  id: string;
  exchange_id: string;
  access_point_id: string;
  owner_id: string;
  item_price: string;
  item_id: string | null;
  units: string;
}

/**
 * Buys Processed Ice from the game's exchange the way the RedBlink Console's market bot buys other items: the listing
 * and its item are removed, and the seller gets a payment entry to collect in game. The Console never buys this item,
 * so the two can't take the same listing. One transaction per sweep: everything happens or nothing does.
 */
class IceBuybackRepository implements IceBuybackStorage {
  private readonly pool: Pool;

  public constructor(connectionString: string, onError: (error: unknown) => void = () => undefined) {
    this.pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000, statement_timeout: 15_000, query_timeout: 20_000, application_name: "arrakis-control-ice-buyback" });
    this.pool.on("error", onError);
  }

  /** `dryRun` does every step and then rolls it back: it proves access and shows what would be bought. */
  public async buy(maxUnitPrice: number, { dryRun = false } = {}): Promise<IcePurchase[]> {
    const connection = await this.pool.connect();
    try {
      // Said out loud, so a login whose transactions are read-only by default (such as `arrakis_readonly`) still works.
      await connection.query("BEGIN READ WRITE");
      const listings = (await connection.query<ListingRow>(CLAIM_SQL, [TEMPLATE_ID, maxUnitPrice])).rows;
      const bought: IcePurchase[] = [];
      for (const listing of listings) {
        // `item_price` stays per unit: the game multiplies it by the stack size when the seller collects.
        const payment = await connection.query<{ id: string }>(
          `INSERT INTO dune.dune_exchange_orders (exchange_id, access_point_id, owner_id, template_id, expiration_time, durability_cur, durability_max, item_price, category_mask, category_depth, is_npc_order)
           VALUES ($1, $2, $3, $4, ${NEVER_EXPIRES}, 1.0, 1.0, $5, 0, 0, FALSE) RETURNING id`,
          [listing.exchange_id, listing.access_point_id, listing.owner_id, TEMPLATE_ID, listing.item_price],
        );
        await connection.query(
          `INSERT INTO dune.dune_exchange_fulfilled_orders (order_id, source_order_id, completion_type, stack_size, original_order_id) VALUES ($1, NULL, ${SOLD_COMPLETION}, $2, $3)`,
          [payment.rows[0]!.id, listing.units, listing.id],
        );
        await connection.query("DELETE FROM dune.dune_exchange_sell_orders WHERE order_id = $1", [listing.id]);
        await connection.query("DELETE FROM dune.dune_exchange_orders WHERE id = $1", [listing.id]);
        if (listing.item_id !== null) await connection.query("DELETE FROM dune.items WHERE id = $1", [listing.item_id]);
        bought.push({ orderId: String(listing.id), seller: String(listing.owner_id), units: Number(listing.units), unitPrice: Number(listing.item_price) });
      }
      await connection.query(dryRun ? "ROLLBACK" : "COMMIT");
      return bought;
    } catch (error: unknown) {
      await connection.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  }

  public close(): Promise<void> {
    return this.pool.end();
  }
}

export { IceBuybackRepository };
export type { IceBuybackStorage, IcePurchase };
