// PoolSignal — tracked-pool registry and collector state.
// DATABASE_URL selects Postgres persistence; without it, the original JSON
// files remain available for local development and offline unit tests.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { getPgPool } from "../db/client";
import type { NormalizedPool } from "../coingecko/adapter";
import type { CohortKind, PoolRecord, PoolStatus } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const REGISTRY_FILE = path.join(DATA_DIR, "pool-registry.json");
const STATE_FILE = path.join(DATA_DIR, "collector-state.json");
const COLLECTOR_WORKER_ID = "snapshot-collector";

export interface CollectorState {
  lastRunAt: string | null;
  lastRunOk: boolean;
  lastRunSummary: string | null;
  /** Round-robin cursor into the registry for the trades rotation. */
  tradeCursor: number;
  runsTotal: number;
  snapshotsTotal: number;
}

export const EMPTY_COLLECTOR_STATE: CollectorState = {
  lastRunAt: null,
  lastRunOk: false,
  lastRunSummary: null,
  tradeCursor: 0,
  runsTotal: 0,
  snapshotsTotal: 0,
};

type TimestampValue = Date | string | null;

function toIso(value: TimestampValue): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

interface RegistryDbRow {
  address: string;
  name: string | null;
  dex_id: string | null;
  base_token_address: string | null;
  quote_token_address: string | null;
  pool_created_at: TimestampValue;
  first_seen_at: TimestampValue;
  last_snapshot_at: TimestampValue;
  last_active_at: TimestampValue;
  last_trade_at: TimestampValue;
  latest_reserve_usd: string | number | null;
  latest_volume_24h_usd: string | number | null;
  latest_txns_24h: number | null;
  snapshot_count: number;
  cohort_kind: string;
  status: string;
  status_reason: string | null;
  status_updated_at: TimestampValue;
}

function nullableNumber(value: string | number | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function loadRegistry(): Promise<Record<string, PoolRecord>> {
  const pg = getPgPool();
  if (pg) {
    const result = await pg.query<RegistryDbRow>(
      `SELECT address, name, dex_id, base_token_address, quote_token_address,
              pool_created_at, first_seen_at, last_snapshot_at, last_active_at,
              last_trade_at, latest_reserve_usd, latest_volume_24h_usd,
              latest_txns_24h, snapshot_count, cohort_kind, status,
              status_reason, status_updated_at
       FROM pools
       WHERE network = 'solana'
       ORDER BY first_seen_at ASC`,
    );
    const registry: Record<string, PoolRecord> = {};
    for (const row of result.rows) {
      const firstSeenAt = toIso(row.first_seen_at) ?? new Date(0).toISOString();
      registry[row.address] = {
        address: row.address,
        name: row.name ?? "",
        dexId: row.dex_id ?? "unknown",
        baseTokenId: row.base_token_address ?? "",
        quoteTokenId: row.quote_token_address ?? "",
        createdOn: toIso(row.pool_created_at),
        firstSeenAt,
        lastSnapshotAt: toIso(row.last_snapshot_at),
        lastActiveAt: toIso(row.last_active_at),
        lastTradeAt: toIso(row.last_trade_at),
        latestReserveUsd: nullableNumber(row.latest_reserve_usd),
        latestVolume24hUsd: nullableNumber(row.latest_volume_24h_usd),
        latestTxns24h: row.latest_txns_24h,
        snapshotCount: row.snapshot_count ?? 0,
        cohortKind: row.cohort_kind as CohortKind,
        status: row.status as PoolStatus,
        statusReason: row.status_reason,
        statusUpdatedAt: toIso(row.status_updated_at),
      };
    }
    return registry;
  }

  try {
    const raw = await readFile(REGISTRY_FILE, "utf8");
    const parsed = JSON.parse(raw) as Record<string, PoolRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveRegistry(
  registry: Record<string, PoolRecord>,
): Promise<void> {
  const pg = getPgPool();
  const sortedRecords = Object.keys(registry).sort().map((key) => registry[key]);
  if (pg) {
    const client = await pg.connect();
    try {
      await client.query("BEGIN");
      for (const record of sortedRecords) {
        await client.query(
          `INSERT INTO pools (
             address, name, dex_id, network, base_token_address,
             quote_token_address, pool_created_at, first_seen_at,
             last_snapshot_at, last_active_at, last_trade_at,
             latest_reserve_usd, latest_volume_24h_usd, latest_txns_24h,
             snapshot_count, cohort_kind, status, status_reason, status_updated_at
           )
           VALUES (
             $1, $2, $3, 'solana', $4, $5, $6, $7, $8, $9, $10,
             $11, $12, $13, $14, $15, $16, $17, $18
           )
           ON CONFLICT (address) DO UPDATE SET
             name = EXCLUDED.name,
             dex_id = EXCLUDED.dex_id,
             base_token_address = EXCLUDED.base_token_address,
             quote_token_address = EXCLUDED.quote_token_address,
             pool_created_at = COALESCE(pools.pool_created_at, EXCLUDED.pool_created_at),
             first_seen_at = LEAST(pools.first_seen_at, EXCLUDED.first_seen_at),
             last_snapshot_at = EXCLUDED.last_snapshot_at,
             last_active_at = EXCLUDED.last_active_at,
             last_trade_at = EXCLUDED.last_trade_at,
             latest_reserve_usd = EXCLUDED.latest_reserve_usd,
             latest_volume_24h_usd = EXCLUDED.latest_volume_24h_usd,
             latest_txns_24h = EXCLUDED.latest_txns_24h,
             snapshot_count = EXCLUDED.snapshot_count,
             cohort_kind = EXCLUDED.cohort_kind,
             status = EXCLUDED.status,
             status_reason = EXCLUDED.status_reason,
             status_updated_at = EXCLUDED.status_updated_at`,
          [
            record.address,
            record.name,
            record.dexId,
            record.baseTokenId || null,
            record.quoteTokenId || null,
            record.createdOn,
            record.firstSeenAt,
            record.lastSnapshotAt,
            record.lastActiveAt,
            record.lastTradeAt,
            record.latestReserveUsd,
            record.latestVolume24hUsd,
            record.latestTxns24h,
            record.snapshotCount,
            record.cohortKind,
            record.status,
            record.statusReason,
            record.statusUpdatedAt,
          ],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  await mkdir(DATA_DIR, { recursive: true });
  const sorted: Record<string, PoolRecord> = {};
  for (const record of sortedRecords) sorted[record.address] = record;
  await writeFile(REGISTRY_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");
}

interface HeartbeatDbRow {
  status: string;
  last_heartbeat_at: TimestampValue;
  last_success_at: TimestampValue;
  last_error: string | null;
  metadata_json: unknown;
}

export async function loadCollectorState(): Promise<CollectorState> {
  const pg = getPgPool();
  if (pg) {
    const result = await pg.query<HeartbeatDbRow>(
      `SELECT status, last_heartbeat_at, last_success_at, last_error, metadata_json
       FROM worker_heartbeats
       WHERE worker_id = $1
       LIMIT 1`,
      [COLLECTOR_WORKER_ID],
    );
    const row = result.rows[0];
    if (!row) return { ...EMPTY_COLLECTOR_STATE };
    const metadata =
      row.metadata_json && typeof row.metadata_json === "object"
        ? (row.metadata_json as Partial<CollectorState>)
        : {};
    return {
      ...EMPTY_COLLECTOR_STATE,
      ...metadata,
      lastRunAt: metadata.lastRunAt ?? toIso(row.last_heartbeat_at),
      lastRunOk: metadata.lastRunOk ?? row.status === "ok",
      lastRunSummary: metadata.lastRunSummary ?? row.last_error,
    };
  }

  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as CollectorState;
    return { ...EMPTY_COLLECTOR_STATE, ...parsed };
  } catch {
    return { ...EMPTY_COLLECTOR_STATE };
  }
}

export async function saveCollectorState(state: CollectorState): Promise<void> {
  const pg = getPgPool();
  if (pg) {
    const lastRunAt = state.lastRunAt ?? new Date().toISOString();
    await pg.query(
      `INSERT INTO worker_heartbeats (
         worker_id, worker_type, status, last_heartbeat_at,
         last_success_at, last_error, metadata_json
       )
       VALUES ($1, 'snapshot_collector', $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (worker_id) DO UPDATE SET
         status = EXCLUDED.status,
         last_heartbeat_at = EXCLUDED.last_heartbeat_at,
         last_success_at = COALESCE(EXCLUDED.last_success_at, worker_heartbeats.last_success_at),
         last_error = EXCLUDED.last_error,
         metadata_json = EXCLUDED.metadata_json`,
      [
        COLLECTOR_WORKER_ID,
        state.lastRunOk ? "ok" : "error",
        lastRunAt,
        state.lastRunOk ? lastRunAt : null,
        state.lastRunOk ? null : state.lastRunSummary,
        JSON.stringify(state),
      ],
    );
    return;
  }

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2) + "\n", "utf8");
}

/**
 * Cohort kind at discovery time: "full-observation" only when PoolSignal
 * found the pool within 1 hour of its creation; otherwise "prospective"
 * (we missed its early life and must not claim that history).
 */
export function cohortKindFor(
  createdOn: string | null,
  firstSeenAt: string,
): CohortKind {
  if (!createdOn) return "prospective";
  const created = new Date(createdOn).getTime();
  const seen = new Date(firstSeenAt).getTime();
  if (Number.isNaN(created) || Number.isNaN(seen)) return "prospective";
  return seen - created <= 3_600_000 ? "full-observation" : "prospective";
}

/** Register a pool discovered from CoinGecko, or return the existing record. */
export function registerPool(
  registry: Record<string, PoolRecord>,
  pool: NormalizedPool,
  nowIso: string,
): { record: PoolRecord; isNew: boolean } {
  const existing = registry[pool.address];
  if (existing) {
    // Keep firstSeenAt / createdOn immutable; refresh display fields.
    existing.name = pool.name;
    existing.dexId = pool.dexId;
    existing.baseTokenId = pool.baseTokenId;
    existing.quoteTokenId = pool.quoteTokenId;
    if (!existing.createdOn && pool.poolCreatedAt) {
      existing.createdOn = pool.poolCreatedAt;
    }
    return { record: existing, isNew: false };
  }
  const record: PoolRecord = {
    address: pool.address,
    name: pool.name,
    dexId: pool.dexId,
    baseTokenId: pool.baseTokenId,
    quoteTokenId: pool.quoteTokenId,
    createdOn: pool.poolCreatedAt,
    firstSeenAt: nowIso,
    lastSnapshotAt: null,
    lastActiveAt: null,
    lastTradeAt: null,
    latestReserveUsd: null,
    latestVolume24hUsd: null,
    latestTxns24h: null,
    snapshotCount: 0,
    cohortKind: cohortKindFor(pool.poolCreatedAt, nowIso),
    status: "insufficient",
    statusReason: "no snapshots yet",
    statusUpdatedAt: nowIso,
  };
  registry[pool.address] = record;
  return { record, isNew: true };
}
