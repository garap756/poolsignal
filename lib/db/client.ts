import { Pool, type PoolClient } from "pg";

const globalForPool = globalThis as typeof globalThis & {
  __poolSignalPgPool?: Pool;
};

/**
 * One small pg.Pool per warm serverless instance. The pool is created lazily
 * and only when DATABASE_URL is configured, so local file-mode development
 * does not open a database connection.
 */
export function getPgPool(): Pool | null {
  // Prefer the direct (unpooled) connection when the host provides one.
  // Neon/Vercel sets DATABASE_URL to a transaction-mode pooler, and the
  // session-level advisory lock in acquirePgAdvisoryLock is released at
  // transaction end under transaction pooling, so the collector guard
  // would silently stop working. A direct connection keeps session
  // semantics; fall back to DATABASE_URL where no unpooled URL exists.
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connectionString) return null;

  if (!globalForPool.__poolSignalPgPool) {
    globalForPool.__poolSignalPgPool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      allowExitOnIdle: true,
    });
  }
  return globalForPool.__poolSignalPgPool;
}

export async function checkPgConnection(): Promise<{
  configured: boolean;
  healthy: boolean;
  error: string | null;
}> {
  const pool = getPgPool();
  if (!pool) return { configured: false, healthy: false, error: null };

  try {
    const result = await pool.query<{
      pools_table: boolean;
      snapshots_table: boolean;
      heartbeats_table: boolean;
      jobs_table: boolean;
      migration_table: boolean;
      alerts_table: boolean;
      evidence_table: boolean;
      snapshot_dedupe_column: boolean;
      score_fingerprint_column: boolean;
      report_payload_column: boolean;
    }>(
      `SELECT
         to_regclass('public.pools') IS NOT NULL AS pools_table,
         to_regclass('public.pool_snapshots') IS NOT NULL AS snapshots_table,
         to_regclass('public.worker_heartbeats') IS NOT NULL AS heartbeats_table,
         to_regclass('public.job_runs') IS NOT NULL AS jobs_table,
         to_regclass('public.pool_migrations') IS NOT NULL AS migration_table,
         to_regclass('public.alerts') IS NOT NULL AS alerts_table,
         to_regclass('public.report_evidence') IS NOT NULL AS evidence_table,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'pool_snapshots'
             AND column_name = 'dedupe_key'
         ) AS snapshot_dedupe_column,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'signals'
             AND column_name = 'score_snapshot_id'
         ) AS score_fingerprint_column,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'reports'
             AND column_name = 'report_json'
         ) AS report_payload_column`,
    );
    const checks = result.rows[0];
    const healthy = Boolean(
      checks?.pools_table &&
      checks.snapshots_table &&
      checks.heartbeats_table &&
      checks.jobs_table &&
      checks.migration_table &&
      checks.alerts_table &&
      checks.evidence_table &&
      checks.snapshot_dedupe_column &&
      checks.score_fingerprint_column &&
      checks.report_payload_column,
    );
    return {
      configured: true,
      healthy,
      error: healthy ? null : "Required PoolSignal 2.0 migrations are not fully applied.",
    };
  } catch {
    return {
      configured: true,
      healthy: false,
      error: "Database connection failed.",
    };
  }
}

/**
 * Acquire a session-level advisory lock for a critical worker. The dedicated
 * client is held for the entire critical section so the lock cannot be
 * released by returning a connection to the pool mid-run.
 */
export async function acquirePgAdvisoryLock(key: string): Promise<() => Promise<void>> {
  const pool = getPgPool();
  if (!pool) return async () => undefined;

  const client: PoolClient = await pool.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [key],
    );
    if (!result.rows[0]?.locked) {
      throw new Error(`Job "${key}" is already running (Postgres advisory lock).`);
    }
    return async () => {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [key]);
      } finally {
        client.release();
      }
    };
  } catch (error) {
    client.release();
    throw error;
  }
}
