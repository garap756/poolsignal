// Snapshot storage adapter.
// Uses Postgres when DATABASE_URL is configured; otherwise preserves the
// JSONL development store. Database errors are not swallowed: production
// must not report a successful collection after losing persistence.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { getPgPool } from "../db/client";

const DATA_DIR = path.join(process.cwd(), "data");
const SNAPSHOT_FILE = path.join(DATA_DIR, "snapshots.jsonl");

export interface LocalSnapshot {
  kind: "pool_snapshot" | "token_snapshot" | "sync_log";
  address: string;
  fetchedAt: string;
  source: string;
  payload: unknown;
}

interface SnapshotPayloadPool {
  name?: string | null;
  dexId?: string | null;
  baseTokenId?: string | null;
  quoteTokenId?: string | null;
  poolCreatedAt?: string | null;
  priceUsd?: number | null;
  reserveUsd?: number | null;
  volume24hUsd?: number | null;
  fdvUsd?: number | null;
  marketCapUsd?: number | null;
  priceChange24hPct?: number | null;
  txns24hBuys?: number | null;
  txns24hSells?: number | null;
}

interface SnapshotDbRow {
  address: string;
  fetched_at: Date | string;
  source: string;
  raw_json: unknown;
}

function snapshotDedupeKey(address: string, fetchedAt: string): string {
  return `${address}:${fetchedAt.slice(0, 16)}`;
}

function rowToSnapshot(row: SnapshotDbRow): LocalSnapshot {
  const fetchedAt =
    row.fetched_at instanceof Date
      ? row.fetched_at.toISOString()
      : new Date(row.fetched_at).toISOString();
  return {
    kind: "pool_snapshot",
    address: row.address,
    fetchedAt,
    source: row.source,
    payload: row.raw_json,
  };
}

async function appendSnapshotToPostgres(snapshot: LocalSnapshot): Promise<boolean> {
  const pg = getPgPool();
  if (!pg) throw new Error("Postgres is not configured.");
  if (snapshot.kind !== "pool_snapshot") {
    throw new Error(`Postgres snapshot adapter does not yet support kind "${snapshot.kind}".`);
  }

  const payload =
    snapshot.payload && typeof snapshot.payload === "object"
      ? (snapshot.payload as { pool?: SnapshotPayloadPool })
      : {};
  const pool = payload.pool ?? {};
  await pg.query(
    `INSERT INTO pools (
       address, name, dex_id, network, base_token_address,
       quote_token_address, pool_created_at
     )
     VALUES ($1, $2, $3, 'solana', $4, $5, $6)
     ON CONFLICT (address) DO UPDATE SET
       name = COALESCE(EXCLUDED.name, pools.name),
       dex_id = COALESCE(EXCLUDED.dex_id, pools.dex_id),
       base_token_address = COALESCE(EXCLUDED.base_token_address, pools.base_token_address),
       quote_token_address = COALESCE(EXCLUDED.quote_token_address, pools.quote_token_address),
       pool_created_at = COALESCE(pools.pool_created_at, EXCLUDED.pool_created_at)`,
    [
      snapshot.address,
      pool.name ?? null,
      pool.dexId ?? null,
      pool.baseTokenId ?? null,
      pool.quoteTokenId ?? null,
      pool.poolCreatedAt ?? null,
    ],
  );

  const inserted = await pg.query(
    `INSERT INTO pool_snapshots (
       pool_id, fetched_at, source, price_usd, reserve_usd, volume_24h_usd,
       fdv_usd, market_cap_usd, price_change_24h_pct, txns_24h_buys,
       txns_24h_sells, raw_json, dedupe_key
     )
     SELECT
       p.id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13
     FROM pools p
     WHERE p.address = $1
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      snapshot.address,
      snapshot.fetchedAt,
      snapshot.source,
      pool.priceUsd ?? null,
      pool.reserveUsd ?? null,
      pool.volume24hUsd ?? null,
      pool.fdvUsd ?? null,
      pool.marketCapUsd ?? null,
      pool.priceChange24hPct ?? null,
      pool.txns24hBuys ?? null,
      pool.txns24hSells ?? null,
      JSON.stringify(snapshot.payload ?? {}),
      snapshotDedupeKey(snapshot.address, snapshot.fetchedAt),
    ],
  );
  return (inserted.rowCount ?? 0) > 0;
}

async function readPostgresSnapshots(
  limit: number,
  address?: string,
): Promise<LocalSnapshot[]> {
  const pg = getPgPool();
  if (!pg) return [];
  const result = address
    ? await pg.query<SnapshotDbRow>(
        `SELECT p.address, s.fetched_at, s.source, s.raw_json
         FROM pool_snapshots s
         JOIN pools p ON p.id = s.pool_id
         WHERE p.address = $1
         ORDER BY s.fetched_at DESC, s.id DESC
         LIMIT $2`,
        [address, limit],
      )
    : await pg.query<SnapshotDbRow>(
        `SELECT p.address, s.fetched_at, s.source, s.raw_json
         FROM pool_snapshots s
         JOIN pools p ON p.id = s.pool_id
         ORDER BY s.fetched_at DESC, s.id DESC
         LIMIT $1`,
        [limit],
      );
  return result.rows.map(rowToSnapshot);
}

export async function appendSnapshot(snapshot: LocalSnapshot): Promise<boolean> {
  if (getPgPool()) return appendSnapshotToPostgres(snapshot);
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await appendFile(SNAPSHOT_FILE, JSON.stringify(snapshot) + "\n", "utf8");
    return true;
  } catch {
    // Local development store remains best-effort for backward compatibility.
    return false;
  }
}

export async function readSnapshots(limit = 100): Promise<LocalSnapshot[]> {
  const pg = getPgPool();
  if (pg) return readPostgresSnapshots(limit);
  const all = await readAllSnapshots();
  return all.slice(-limit).reverse();
}

/** Read recent observations in chronological order. */
export async function readAllSnapshots(maxLines = 5000): Promise<LocalSnapshot[]> {
  if (getPgPool()) {
    const rows = await readPostgresSnapshots(maxLines);
    return rows.reverse();
  }
  try {
    const raw = await readFile(SNAPSHOT_FILE, "utf8");
    const lines = raw.trim().split("\n").filter(Boolean).slice(-maxLines);
    const out: LocalSnapshot[] = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line) as LocalSnapshot);
      } catch {
        // Skip a corrupt line; one bad line must not lose the whole history.
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Total number of pool snapshots in the active persistence backend. */
export async function snapshotCount(): Promise<number> {
  const pg = getPgPool();
  if (pg) {
    const result = await pg.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM pool_snapshots",
    );
    return Number(result.rows[0]?.count ?? 0);
  }
  try {
    const raw = await readFile(SNAPSHOT_FILE, "utf8");
    return raw.trim() ? raw.trim().split("\n").filter(Boolean).length : 0;
  } catch {
    return 0;
  }
}

/** Deduplicate at database level as well as at the collector call site. */
export async function hasSnapshotInMinute(
  address: string,
  observedAt: string,
): Promise<boolean> {
  const pg = getPgPool();
  if (pg) {
    const result = await pg.query(
      "SELECT 1 FROM pool_snapshots WHERE dedupe_key = $1 LIMIT 1",
      [snapshotDedupeKey(address, observedAt)],
    );
    return (result.rowCount ?? 0) > 0;
  }

  const minute = observedAt.slice(0, 16);
  const all = await readAllSnapshots();
  return all.some(
    (snapshot) =>
      snapshot.kind === "pool_snapshot" &&
      snapshot.address === address &&
      snapshot.fetchedAt.slice(0, 16) === minute,
  );
}

/** Snapshots for one pool, newest first. */
export async function readSnapshotsByAddress(
  address: string,
  limit = 100,
): Promise<LocalSnapshot[]> {
  if (getPgPool()) return readPostgresSnapshots(limit, address);
  const all = await readAllSnapshots();
  return all
    .filter((snapshot) => snapshot.kind === "pool_snapshot" && snapshot.address === address)
    .slice(-limit)
    .reverse();
}
