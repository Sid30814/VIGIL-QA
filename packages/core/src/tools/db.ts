/**
 * DB tool — read-only access for verifying application state after UI/API
 * actions. Deliberately SELECT-only: QA agents should never mutate prod.
 *
 * When no DATABASE_URL is configured the tool reports itself unavailable and
 * agents skip DB assertions rather than fail.
 */
export interface QueryResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
}

export interface DbTool {
  readonly available: boolean;
  query(sql: string, params?: unknown[]): Promise<QueryResult>;
  close(): Promise<void>;
}

export class PostgresDbTool implements DbTool {
  private pool: unknown;
  readonly available: boolean;

  constructor(private connectionString?: string) {
    // `Boolean(...)` coerces `string | undefined` to a strict boolean (`true` only for non-empty strings).
    this.available = Boolean(connectionString);
  }

  private async getPool(): Promise<{
    query: (sql: string, params?: unknown[]) => Promise<{
      rows: Record<string, unknown>[];
      rowCount: number | null;
    }>;
    end: () => Promise<void>;
  }> {
    // `as never` bypasses TypeScript's structural check on `private pool: unknown` after the `if (this.pool)` guard.
    if (this.pool) return this.pool as never;
    if (!this.connectionString) throw new Error("DATABASE_URL not configured");
    // Same dynamic `import()` pattern as `provider.ts`: loads `pg` only when `DATABASE_URL` is configured.
    const pg = await import("pg");
    // Handles both ESM default export and CommonJS `pg.Pool` interop.
    const Pool = (pg.default ?? pg).Pool;
    // Caps connection pool at `max: 4` so QA assertions don't exhaust the target app's Postgres connection limit.
    this.pool = new Pool({ connectionString: this.connectionString, max: 4 });
    return this.pool as never;
  }

  async query(sql: string, params: unknown[] = []): Promise<QueryResult> {
    if (!this.available) throw new Error("DB tool unavailable");
    // Regex `/^\s*(select|with)\b/i`: enforces read-only safety by allowing only queries starting with `SELECT` or `WITH` (CTEs), blocking `INSERT`/`UPDATE`/`DELETE`/`DROP`.
    if (!/^\s*(select|with)\b/i.test(sql)) {
      throw new Error("DB tool is read-only: only SELECT/WITH allowed");
    }
    const started = Date.now();
    const pool = await this.getPool();
    // Uses parameterized query (`$1, $2` + `params`) to prevent SQL injection.
    const res = await pool.query(sql, params);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? 0,
      durationMs: Date.now() - started,
    };
  }

  async close(): Promise<void> {
    const pool = this.pool as { end?: () => Promise<void> } | undefined;
    await pool?.end?.().catch(() => {});
  }
}

// Null-object pattern: satisfies `DbTool` with `available = false` when no `DATABASE_URL` is set.
export class NoopDbTool implements DbTool {
  readonly available = false;
  async query(): Promise<QueryResult> {
    throw new Error("DB tool unavailable — set DATABASE_URL to enable");
  }
  async close(): Promise<void> {}
}

// Factory: chooses `PostgresDbTool` when `DATABASE_URL` is set, otherwise `NoopDbTool`.
export function createDbTool(): DbTool {
  const url = process.env.DATABASE_URL;
  return url ? new PostgresDbTool(url) : new NoopDbTool();
}
