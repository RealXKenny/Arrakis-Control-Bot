import type { Pool, PoolClient } from "pg";

import type { ViewerColumn, ViewerRowsPage, ViewerRowsRequest, ViewerTable } from "../../http/dashboard/DashboardDatabaseClient.js";

/** A request the viewer refuses with a message safe to show the owner (no SQL, no data). */
export class ViewerRefusal extends Error {}

/** Columns whose values are never sent to the dashboard. */
const HIDDEN_COLUMN = /(password|passwd|secret|token|api_?key|private_?key|credential)/i;
const HIDDEN = "[hidden]";
const CELL_LIMIT = 4_000;
/** If a page still comes out larger than this, cells are cut shorter so the answer fits the dashboard's body limit. */
const PAGE_BYTES = 1_200_000;
const SHORT_CELL_LIMIT = 300;
const COUNT_CAP = 100_000;
const STATEMENT_TIMEOUT_MS = 5_000;

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;

const COLUMNS_SQL = `SELECT c.table_schema AS schema, c.table_name AS name, c.column_name AS column, c.data_type AS type, c.is_nullable = 'YES' AS nullable
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE t.table_type = 'BASE TABLE' AND c.table_schema NOT IN ('pg_catalog', 'information_schema') AND c.table_schema NOT LIKE 'pg_toast%'`;

interface ColumnRow {
  schema: string;
  name: string;
  column: string;
  type: string;
  nullable: boolean;
}

function toColumn(row: ColumnRow): ViewerColumn {
  return { name: row.column, type: row.type, nullable: row.nullable, hidden: HIDDEN_COLUMN.test(row.column) };
}

/** One PostgreSQL value as text: dates as ISO, binary as its size, JSON and arrays as JSON, long text cut. */
export function cellText(value: unknown, limit = CELL_LIMIT): string | null {
  if (value === null || value === undefined) return null;
  let text: string;
  if (value instanceof Date) text = Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  else if (Buffer.isBuffer(value)) text = `<${value.length} bytes>`;
  else if (typeof value === "object") text = JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item));
  else text = String(value);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

/**
 * Read-only queries for the dashboard's owner database viewer. Every query runs in a READ ONLY transaction with a
 * 5-second statement timeout on the background pool. Table and column names are checked against the catalog and then
 * quoted; values only travel as parameters. There is no free-form SQL.
 */
export class DatabaseViewerRepository {
  public constructor(private readonly pool: Pool) {}

  public async tables(): Promise<ViewerTable[]> {
    return this.readOnly(async (client) => {
      const [columns, estimates] = await Promise.all([
        client.query<ColumnRow>(`${COLUMNS_SQL} ORDER BY c.table_schema, c.table_name, c.ordinal_position`),
        client.query<{ schema: string; name: string; estimate: string }>(
          `SELECT n.nspname AS schema, c.relname AS name, GREATEST(c.reltuples, 0)::bigint::text AS estimate
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')`,
        ),
      ]);
      const estimate = new Map(estimates.rows.map((row) => [`${row.schema}.${row.name}`, Number(row.estimate)]));
      const tables = new Map<string, ViewerTable>();
      for (const row of columns.rows) {
        const id = `${row.schema}.${row.name}`;
        let table = tables.get(id);
        if (!table) {
          table = { schema: row.schema, name: row.name, estimatedRows: estimate.get(id) ?? 0, columns: [] };
          tables.set(id, table);
        }
        table.columns.push(toColumn(row));
      }
      return [...tables.values()];
    });
  }

  public async rows(request: ViewerRowsRequest): Promise<ViewerRowsPage> {
    return this.readOnly(async (client) => {
      const catalog = await client.query<ColumnRow>(`${COLUMNS_SQL} AND c.table_schema = $1 AND c.table_name = $2 ORDER BY c.ordinal_position`, [request.schema, request.table]);
      if (catalog.rows.length === 0) throw new ViewerRefusal("That table does not exist.");
      const columns = catalog.rows.map(toColumn);
      const names = new Set(columns.map((column) => column.name));
      if (request.orderBy !== null && !names.has(request.orderBy)) throw new ViewerRefusal("That sort column does not exist.");
      const filterColumn = request.filter ? columns.find((column) => column.name === request.filter?.column) : undefined;
      if (request.filter && (!filterColumn || filterColumn.hidden)) throw new ViewerRefusal("That filter column cannot be searched.");

      const orderBy = request.orderBy ?? (await this.primaryKeyColumn(client, request.schema, request.table)) ?? columns[0]!.name;
      const from = `${quote(request.schema)}.${quote(request.table)}`;
      const where = request.filter ? `WHERE ${quote(request.filter.column)}::text ILIKE $1` : "";
      const params = request.filter ? [likePattern(request.filter.contains)] : [];
      const counted = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM (SELECT 1 FROM ${from} ${where} LIMIT ${COUNT_CAP + 1}) matching`, params);
      const result = await client.query<unknown[]>({
        text: `SELECT * FROM ${from} ${where} ORDER BY ${quote(orderBy)} ${request.descending ? "DESC" : "ASC"} NULLS LAST LIMIT ${request.limit} OFFSET ${request.offset}`,
        values: params,
        rowMode: "array",
      });
      // Dev note: SELECT * answers in catalog order; we still map by field name so a hidden column can never slip.
      const shown = result.fields.map((field) => columns.find((column) => column.name === field.name) ?? { name: field.name, type: "unknown", nullable: true, hidden: HIDDEN_COLUMN.test(field.name) });
      const render = (limit: number): Array<Array<string | null>> =>
        result.rows.map((row) => row.map((value, index) => (value !== null && value !== undefined && shown[index]!.hidden ? HIDDEN : cellText(value, limit))));
      let rows = render(CELL_LIMIT);
      if (JSON.stringify(rows).length > PAGE_BYTES) rows = render(SHORT_CELL_LIMIT);
      const total = counted.rows[0]?.total ?? 0;
      return {
        schema: request.schema,
        table: request.table,
        columns: shown,
        rows,
        offset: request.offset,
        limit: request.limit,
        total: Math.min(total, COUNT_CAP),
        totalCapped: total > COUNT_CAP,
        orderBy,
        descending: request.descending,
      };
    });
  }

  private async primaryKeyColumn(client: PoolClient, schema: string, table: string): Promise<string | null> {
    const result = await client.query<{ column: string }>(
      `SELECT a.attname AS column
         FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
        WHERE i.indisprimary AND i.indrelid = to_regclass(quote_ident($1) || '.' || quote_ident($2))`,
      [schema, table],
    );
    return result.rows[0]?.column ?? null;
  }

  private async readOnly<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
