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
  const connectionString = process.env.DATABASE_URL;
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
    await pool.query("SELECT 1");
    return { configured: true, healthy: true, error: null };
  } catch (error) {
    return {
      configured: true,
      healthy: false,
      error: error instanceof Error ? error.message : "Database connection failed",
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
