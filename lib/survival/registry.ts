// PoolSignal — tracked-pool registry (Phase 2, local JSON store).
// Dev-only stand-in for the Postgres pools table: data/pool-registry.json
// holds one PoolRecord per tracked pool, keyed by address.
// The Postgres schema (lib/db/schema.ts) remains the source of truth.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { NormalizedPool } from "../coingecko/adapter";
import type { CohortKind, PoolRecord } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const REGISTRY_FILE = path.join(DATA_DIR, "pool-registry.json");
const STATE_FILE = path.join(DATA_DIR, "collector-state.json");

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

export async function loadRegistry(): Promise<Record<string, PoolRecord>> {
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
  await mkdir(DATA_DIR, { recursive: true });
  const sorted: Record<string, PoolRecord> = {};
  for (const key of Object.keys(registry).sort()) sorted[key] = registry[key];
  await writeFile(REGISTRY_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");
}

export async function loadCollectorState(): Promise<CollectorState> {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as CollectorState;
    return { ...EMPTY_COLLECTOR_STATE, ...parsed };
  } catch {
    return { ...EMPTY_COLLECTOR_STATE };
  }
}

export async function saveCollectorState(state: CollectorState): Promise<void> {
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
