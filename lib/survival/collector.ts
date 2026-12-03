// PoolSignal — snapshot collector (Phase 2).
// One run: (1) discover newest Solana pools via megafilter (Analyst) with
// public new_pools fallback, registering anything new; (2) snapshot the
// tracked set (most recently discovered first, capped) via pool detail;
// (3) rotate a small subset through the trades endpoint to fill
// last_trade_at. Snapshots are deduplicated per pool + UTC minute and
// appended to data/snapshots.jsonl with full provenance.
// Rate limits: ~36 calls per full run (1 discovery + 30 detail + 5 trades),
// sequential with a small delay; on 429 the run backs off once (10s) and
// then stops as "partial" instead of hammering the API.

import { getFilteredPools, getLatestTradeTimestamp, getNewPools, getPool, normalizePool, type NormalizedPool } from "../coingecko/adapter";
import { acquirePgAdvisoryLock } from "../db/client";
import { isCoinGeckoRateLimit } from "../api/response";
import { buildPeerGroup, scorePoolCanonical } from "../analytics/score-service";
import { appendSnapshot, hasSnapshotInMinute, readSnapshotsByAddress } from "../store/local-snapshots";
import { classifyPoolStatus, DEFAULT_SURVIVAL_THRESHOLD_USD } from "./cohorts";
import {
  loadCollectorState,
  loadRegistry,
  registerPool,
  saveCollectorState,
  saveRegistry,
  type CollectorState,
} from "./registry";
import type { PoolRecord } from "./types";
import { finishCollectorJob, startCollectorJob } from "./job-store";

export const DEFAULT_DISCOVERY_LIMIT = 20;
export const DEFAULT_TRACKED_LIMIT = 30;
export const DEFAULT_TRADES_PER_RUN = 5;

export type CollectMode = "full" | "discovery" | "snapshot";

export interface CollectOptions {
  mode?: CollectMode;
  discoveryLimit?: number;
  trackedLimit?: number;
  tradesPerRun?: number;
  survivalThresholdUsd?: number;
}

export interface CollectReport {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  partial: boolean;
  mode: CollectMode;
  discovered: number;
  newlyRegistered: number;
  snapshotsWritten: number;
  snapshotsSkippedDuplicate: number;
  tradesUpdated: number;
  poolsTracked: number;
  errors: string[];
  dataKind: "live" | "mock";
  source: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function txns24h(pool: NormalizedPool): number | null {
  if (pool.txns24hBuys === null && pool.txns24hSells === null) return null;
  return (pool.txns24hBuys ?? 0) + (pool.txns24hSells ?? 0);
}

/** Refresh a registry record from a fresh snapshot observation. */
function applyObservation(
  record: PoolRecord,
  pool: NormalizedPool,
  observedAt: string,
  thresholdUsd: number,
  now: Date,
): void {
  record.lastSnapshotAt = observedAt;
  record.latestReserveUsd = pool.reserveUsd;
  record.latestVolume24hUsd = pool.volume24hUsd;
  record.latestTxns24h = txns24h(pool);
  record.snapshotCount += 1;
  const txns = txns24h(pool);
  if ((txns !== null && txns > 0) || (pool.volume24hUsd ?? 0) > 0) {
    record.lastActiveAt = observedAt;
  }
  const { status, reason } = classifyPoolStatus(
    {
      lastSnapshotAt: record.lastSnapshotAt,
      latestReserveUsd: record.latestReserveUsd,
      latestVolume24hUsd: record.latestVolume24hUsd,
      latestTxns24h: record.latestTxns24h,
    },
    { survivalThresholdUsd: thresholdUsd, now },
  );
  record.status = status;
  record.statusReason = reason;
  record.statusUpdatedAt = now.toISOString();
}

export async function collectSnapshots(options: CollectOptions = {}): Promise<CollectReport> {
  const mode = options.mode ?? "full";
  const discoveryLimit = options.discoveryLimit ?? DEFAULT_DISCOVERY_LIMIT;
  const trackedLimit = options.trackedLimit ?? DEFAULT_TRACKED_LIMIT;
  const tradesPerRun = options.tradesPerRun ?? DEFAULT_TRADES_PER_RUN;
  const thresholdUsd = options.survivalThresholdUsd ?? DEFAULT_SURVIVAL_THRESHOLD_USD;
  const startedAt = new Date().toISOString();
  const now = new Date();

  const report: CollectReport = {
    startedAt,
    finishedAt: startedAt,
    ok: false,
    partial: false,
    mode,
    discovered: 0,
    newlyRegistered: 0,
    snapshotsWritten: 0,
    snapshotsSkippedDuplicate: 0,
    tradesUpdated: 0,
    poolsTracked: 0,
    errors: [],
    dataKind: "live",
    source: "/onchain/pools/megafilter",
  };

  // Database deployments use a session-level advisory lock so a manual
  // request cannot overlap a scheduled run. File-mode development remains
  // unlocked and is protected by local-only usage.
  const releaseLock = await acquirePgAdvisoryLock("poolsignal:snapshot-collector");
  let jobRunId: string | null = null;
  let registry: Record<string, PoolRecord> = {};
  let state: CollectorState = {
    lastRunAt: null,
    lastRunOk: false,
    lastRunSummary: null,
    tradeCursor: 0,
    runsTotal: 0,
    snapshotsTotal: 0,
  };
  let registryLoaded = false;
  let stateLoaded = false;

  // Discovery list of this run (hoisted: the snapshot batch below is
  // scored against the canonical peer group built from it).
  let discoveryPools: NormalizedPool[] = [];
  let discoveryFetchedAt = "";

  try {
    jobRunId = await startCollectorJob(startedAt, {
      mode,
      discoveryLimit,
      trackedLimit,
      tradesPerRun,
    });
    registry = await loadRegistry();
    registryLoaded = true;
    state = await loadCollectorState();
    stateLoaded = true;

    // --- 1. Discovery: newest pools, register anything new. ---
    if (mode !== "snapshot") {
      try {
        let result;
        try {
          result = await getFilteredPools({ page: 1, sort: "pool_created_at_desc" });
        } catch (err) {
          if (isCoinGeckoRateLimit(err)) throw err;
          result = await getNewPools(1);
        }
        const pools = result.data.data
          .slice(0, discoveryLimit)
          .map((p) => normalizePool(p, result.source, result.fetchedAt));
        discoveryPools = pools;
        discoveryFetchedAt = result.fetchedAt;
        report.source = result.source;
        report.discovered = pools.length;
        for (const pool of pools) {
          const { isNew } = registerPool(registry, pool, now.toISOString());
          if (isNew) report.newlyRegistered += 1;
        }
      } catch (err) {
        if (isCoinGeckoRateLimit(err)) {
          report.errors.push("discovery rate-limited (429) — run aborted, no mock snapshots written");
          report.partial = true;
        } else {
          report.errors.push(
            `discovery failed: ${err instanceof Error ? err.message : "unknown error"}`,
          );
          report.partial = true;
        }
      }
    }

    // --- 2. Snapshot the tracked set (most recently discovered first). ---
    if (mode !== "discovery" && !report.partial) {
      const tracked = Object.values(registry)
        .sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt))
        .slice(0, trackedLimit);
      const fetched: NormalizedPool[] = [];
      for (const record of tracked) {
        try {
          const res = await getPool(record.address);
          fetched.push(normalizePool(res.data.data, res.source, res.fetchedAt));
        } catch (err) {
          if (isCoinGeckoRateLimit(err)) {
            // One backoff, then stop — never hammer a rate-limited API.
            await sleep(10_000);
            try {
              const res = await getPool(record.address);
              fetched.push(normalizePool(res.data.data, res.source, res.fetchedAt));
            } catch (retryErr) {
              if (isCoinGeckoRateLimit(retryErr)) {
                report.errors.push(
                  `rate-limited (429) while snapshotting ${record.address} — run stopped as partial`,
                );
                report.partial = true;
                break;
              }
              report.errors.push(
                `snapshot failed for ${record.address}: ${retryErr instanceof Error ? retryErr.message : "unknown"}`,
              );
              continue;
            }
          } else if (err && typeof err === "object" && "status" in err && (err as { status: number }).status === 404) {
            // Pool no longer exists on CoinGecko: mark missing, keep the record.
            const { status, reason } = classifyPoolStatus(
              {
                lastSnapshotAt: record.lastSnapshotAt,
                latestReserveUsd: record.latestReserveUsd,
                latestVolume24hUsd: record.latestVolume24hUsd,
                latestTxns24h: record.latestTxns24h,
              },
              { survivalThresholdUsd: thresholdUsd, now },
            );
            record.status = status === "missing" ? "missing" : status;
            record.statusReason = `pool detail returned 404 — ${reason}`;
            record.statusUpdatedAt = now.toISOString();
            continue;
          } else {
            report.errors.push(
              `snapshot failed for ${record.address}: ${err instanceof Error ? err.message : "unknown error"}`,
            );
            continue;
          }
        }
        await sleep(50); // polite pacing between detail calls
      }

      // Score the batch against the canonical peer group (v1.1.0): the
      // discovery list of this run. Fallback when discovery was skipped or
      // failed (mode "snapshot"): the batch itself — still one group for
      // the whole batch, and the group id records which one it was.
      const peerGroup =
        discoveryPools.length > 0
          ? buildPeerGroup(discoveryPools, discoveryFetchedAt, "megafilter")
          : buildPeerGroup(fetched, fetched[0]?.fetchedAt ?? now.toISOString(), "megafilter");
      for (const pool of fetched) {
        const record = registry[pool.address];
        if (!record) continue;
        if (await hasSnapshotInMinute(pool.address, pool.fetchedAt)) {
          report.snapshotsSkippedDuplicate += 1;
          continue;
        }
        // Phase 2: reserve-change input for LHS now comes from real history
        // (latest prior snapshot within 48h), not null.
        let reserveChange24hPct: number | null = null;
        const prior = (await readSnapshotsByAddress(pool.address, 1))[0];
        const priorPool = (prior?.payload as { pool?: NormalizedPool } | undefined)?.pool;
        if (priorPool && priorPool.reserveUsd && pool.reserveUsd) {
          const ageMs = new Date(pool.fetchedAt).getTime() - new Date(prior.fetchedAt).getTime();
          if (ageMs > 0 && ageMs <= 48 * 3_600_000) {
            reserveChange24hPct =
              ((pool.reserveUsd - priorPool.reserveUsd) / priorPool.reserveUsd) * 100;
          }
        }
        const scores = scorePoolCanonical(pool, peerGroup, {
          sourceKind: "live",
          reserveChange24hPct,
        });
        const persisted = await appendSnapshot({
          kind: "pool_snapshot",
          address: pool.address,
          fetchedAt: pool.fetchedAt,
          source: pool.source,
          payload: { pool, scores },
        });
        if (!persisted) {
          report.errors.push(`snapshot persistence returned no insert for ${pool.address}`);
          report.partial = true;
          continue;
        }
        applyObservation(record, pool, pool.fetchedAt, thresholdUsd, now);
        report.snapshotsWritten += 1;
      }
    }

    // --- 3. Trades rotation: fill last_trade_at for a few pools per run. ---
    if (mode !== "discovery" && !report.partial && tradesPerRun > 0) {
      const keys = Object.keys(registry).sort();
      for (let i = 0; i < tradesPerRun && keys.length > 0; i += 1) {
        const address = keys[state.tradeCursor % keys.length];
        state.tradeCursor = (state.tradeCursor + 1) % keys.length;
        try {
          const ts = await getLatestTradeTimestamp(address);
          const record = registry[address];
          if (ts && record && (!record.lastTradeAt || ts > record.lastTradeAt)) {
            record.lastTradeAt = ts;
            report.tradesUpdated += 1;
          }
        } catch {
          // Trades are best-effort: never fail a run over last_trade_at.
        }
        await sleep(50);
      }
    }

    // --- 4. Recompute status for pools not snapshotted this run (they may
    // have crossed the 48h missing window since the last run). ---
    for (const record of Object.values(registry)) {
      if (!record.lastSnapshotAt) continue;
      const { status, reason } = classifyPoolStatus(
        {
          lastSnapshotAt: record.lastSnapshotAt,
          latestReserveUsd: record.latestReserveUsd,
          latestVolume24hUsd: record.latestVolume24hUsd,
          latestTxns24h: record.latestTxns24h,
        },
        { survivalThresholdUsd: thresholdUsd, now },
      );
      if (record.status !== status) {
        record.status = status;
        record.statusReason = reason;
        record.statusUpdatedAt = now.toISOString();
      }
    }

    report.poolsTracked = Object.keys(registry).length;
  } catch (err) {
    report.errors.push(err instanceof Error ? err.message : "unknown collector error");
    report.partial = true;
  } finally {
    if (registryLoaded) {
      try {
        await saveRegistry(registry);
      } catch (error) {
        report.errors.push(
          `registry persistence failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
        report.partial = true;
      }
    }

    report.finishedAt = new Date().toISOString();
    report.ok = report.errors.length === 0 && !report.partial;

    if (stateLoaded) {
      state.lastRunAt = report.finishedAt;
      state.lastRunOk = report.ok;
      state.lastRunSummary = [
        `discovered=${report.discovered}`,
        `new=${report.newlyRegistered}`,
        `snapshots=${report.snapshotsWritten}`,
        `dup-skipped=${report.snapshotsSkippedDuplicate}`,
        `trades=${report.tradesUpdated}`,
        `tracked=${report.poolsTracked}`,
        report.partial ? "partial" : "complete",
      ].join(" ");
      state.runsTotal += 1;
      state.snapshotsTotal += report.snapshotsWritten;
      try {
        await saveCollectorState(state);
      } catch (error) {
        report.errors.push(
          `collector heartbeat persistence failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
        report.ok = false;
        report.partial = true;
      }
    }

    if (jobRunId) {
      try {
        report.finishedAt = new Date().toISOString();
        await finishCollectorJob(jobRunId, report);
      } catch (error) {
        report.errors.push(
          `job-run persistence failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
        report.ok = false;
        report.partial = true;
      }
    }

    await releaseLock();
  }

  report.finishedAt = report.finishedAt || new Date().toISOString();
  return report;
}
