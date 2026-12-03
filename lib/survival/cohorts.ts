// PoolSignal — survival cohorts (Phase 2, pure functions).
// All classification is deterministic and testable; every number traces
// back to snapshots + timestamps. A pool that is no longer detected is
// "missing" — inactive, missing data, or migrated/delisted. It is NEVER
// labelled a rug pull: PoolSignal does not know why a pool disappeared.

import { computeSurvivalRate } from "../analytics/survival";
import type { ScoreInputRef } from "../analytics/types";
import type { LocalSnapshot } from "../store/local-snapshots";
import type {
  AgeBucket,
  AgeBucketSummary,
  CohortCheckpoint,
  CreationCohort,
  DexSummary,
  PoolHistory,
  PoolHistoryPoint,
  PoolRecord,
  PoolStatus,
  SurvivalSummary,
} from "./types";

/** Reserve USD a pool must hold to count as "alive". Documented default. */
export const DEFAULT_SURVIVAL_THRESHOLD_USD = 1_000;

/** A pool with no snapshot newer than this is "missing" (not detected). */
export const MISSING_AFTER_MS = 48 * 3_600_000;

/** Age of a pool in days from createdOn; null when createdOn is missing/invalid. */
export function ageDays(createdOn: string | null, now: Date = new Date()): number | null {
  if (!createdOn) return null;
  const created = new Date(createdOn).getTime();
  if (Number.isNaN(created)) return null;
  return Math.max(0, (now.getTime() - created) / 86_400_000);
}

export function ageBucket(createdOn: string | null, now: Date = new Date()): AgeBucket {
  const age = ageDays(createdOn, now);
  if (age === null) return "unknown";
  if (age < 1) return "0-1d";
  if (age < 7) return "1-7d";
  if (age < 30) return "7-30d";
  return "30d+";
}

export function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 100) / 100;
}

export interface ClassifyOptions {
  survivalThresholdUsd?: number;
  /** "now" for the missing-window check. */
  now?: Date;
}

export interface PoolObservation {
  /** Latest snapshot observedAt, or null when never snapshotted. */
  lastSnapshotAt: string | null;
  latestReserveUsd: number | null;
  latestVolume24hUsd: number | null;
  latestTxns24h: number | null;
}

function txnsOf(pool: { txns24hBuys: number | null; txns24hSells: number | null }): number | null {
  if (pool.txns24hBuys === null && pool.txns24hSells === null) return null;
  return (pool.txns24hBuys ?? 0) + (pool.txns24hSells ?? 0);
}

/**
 * Classify one pool from its latest observation.
 *   survived     — fresh snapshot, reserve >= threshold, activity present
 *   inactive     — fresh snapshot, but reserve below threshold or no activity
 *   insufficient — fresh snapshot but reserve/activity fields missing, or never snapshotted
 *   missing      — no snapshot within the last 48h (not detected recently)
 * "missing" is a data statement, not an accusation: the pool may be
 * inactive, delisted, migrated, or simply unobserved.
 */
export function classifyPoolStatus(
  obs: PoolObservation,
  options: ClassifyOptions = {},
): { status: PoolStatus; reason: string } {
  const threshold = options.survivalThresholdUsd ?? DEFAULT_SURVIVAL_THRESHOLD_USD;
  const now = options.now ?? new Date();

  if (!obs.lastSnapshotAt) {
    return { status: "insufficient", reason: "no snapshots yet" };
  }
  const lastSeen = new Date(obs.lastSnapshotAt).getTime();
  if (Number.isNaN(lastSeen)) {
    return { status: "insufficient", reason: "latest snapshot timestamp invalid" };
  }
  if (now.getTime() - lastSeen > MISSING_AFTER_MS) {
    return {
      status: "missing",
      reason: `no snapshot in the last 48h (last seen ${obs.lastSnapshotAt}) — pool not detected; may be inactive, delisted, or migrated, not necessarily a rug pull`,
    };
  }
  if (obs.latestReserveUsd === null || obs.latestTxns24h === null) {
    return {
      status: "insufficient",
      reason: "latest snapshot lacks reserve or transaction data",
    };
  }
  const hasActivity =
    obs.latestTxns24h > 0 || (obs.latestVolume24hUsd ?? 0) > 0;
  if (obs.latestReserveUsd >= threshold && hasActivity) {
    return {
      status: "survived",
      reason: `reserve $${obs.latestReserveUsd.toFixed(2)} >= $${threshold} and activity present (${obs.latestTxns24h} txns/24h)`,
    };
  }
  if (obs.latestReserveUsd < threshold) {
    return {
      status: "inactive",
      reason: `reserve $${obs.latestReserveUsd.toFixed(2)} below survival threshold $${threshold}`,
    };
  }
  return { status: "inactive", reason: "no activity in the last 24h (0 txns, $0 volume)" };
}

/** Classify a pool from one snapshot payload (used for history points). */
export function classifySnapshot(
  pool: {
    reserveUsd: number | null;
    volume24hUsd: number | null;
    txns24hBuys: number | null;
    txns24hSells: number | null;
  },
  observedAt: string,
  options: ClassifyOptions = {},
): { status: PoolStatus; reason: string } {
  // For a historical point, "now" is the snapshot time itself, so the
  // missing-window check compares the snapshot against itself (fresh).
  return classifyPoolStatus(
    {
      lastSnapshotAt: observedAt,
      latestReserveUsd: pool.reserveUsd,
      latestVolume24hUsd: pool.volume24hUsd,
      latestTxns24h: txnsOf(pool),
    },
    { ...options, now: new Date(observedAt) },
  );
}

interface BucketCounts {
  total: number;
  survived: number;
  inactive: number;
  insufficient: number;
  missing: number;
  reserves: number[];
}

function emptyCounts(): BucketCounts {
  return { total: 0, survived: 0, inactive: 0, insufficient: 0, missing: 0, reserves: [] };
}

function addToCounts(c: BucketCounts, record: PoolRecord): void {
  c.total += 1;
  if (record.status === "survived") c.survived += 1;
  else if (record.status === "inactive") c.inactive += 1;
  else if (record.status === "insufficient") c.insufficient += 1;
  else c.missing += 1;
  if (record.latestReserveUsd !== null) c.reserves.push(record.latestReserveUsd);
}

function survivalRateOf(c: BucketCounts, cohortId: string): number | null {
  const ref: ScoreInputRef = {
    source: "poolsignal:survival",
    fetchedAt: new Date().toISOString(),
    subject: cohortId,
  };
  const decidable = c.survived + c.inactive;
  if (decidable === 0) return null;
  // computeSurvivalRate(total = decidable, alive = survived) so pools with
  // insufficient/missing data never dilute the rate — they are reported
  // separately in the counts instead.
  const rate = computeSurvivalRate(
    { cohortId, alivePools: c.survived, totalPools: decidable, survivalThresholdUsd: DEFAULT_SURVIVAL_THRESHOLD_USD, ageDays: 0 },
    ref,
  );
  return rate.value;
}

const AGE_BUCKETS: AgeBucket[] = ["0-1d", "1-7d", "7-30d", "30d+", "unknown"];

function buildAgeBuckets(records: PoolRecord[], now: Date): AgeBucketSummary[] {
  const byBucket = new Map<AgeBucket, BucketCounts>();
  for (const b of AGE_BUCKETS) byBucket.set(b, emptyCounts());
  for (const r of records) {
    addToCounts(byBucket.get(ageBucket(r.createdOn, now))!, r);
  }
  return AGE_BUCKETS.map((bucket) => {
    const c = byBucket.get(bucket)!;
    return {
      bucket,
      total: c.total,
      survived: c.survived,
      inactive: c.inactive,
      insufficient: c.insufficient,
      missing: c.missing,
      survivalRate: survivalRateOf(c, `age:${bucket}`),
      medianReserveUsd: median(c.reserves),
    };
  });
}

function buildByDex(records: PoolRecord[]): DexSummary[] {
  const byDex = new Map<string, BucketCounts>();
  for (const r of records) {
    if (!byDex.has(r.dexId)) byDex.set(r.dexId, emptyCounts());
    addToCounts(byDex.get(r.dexId)!, r);
  }
  return [...byDex.entries()]
    .map(([dexId, c]) => ({
      dexId,
      total: c.total,
      survived: c.survived,
      inactive: c.inactive,
      insufficient: c.insufficient,
      missing: c.missing,
      survivalRate: survivalRateOf(c, `dex:${dexId}`),
      medianReserveUsd: median(c.reserves),
    }))
    .sort((a, b) => b.total - a.total);
}

interface SnapshotPoint {
  observedAt: string;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  txns24h: number | null;
  priceUsd: number | null;
}

function snapshotsOfPool(
  snapshots: LocalSnapshot[],
  address: string,
): SnapshotPoint[] {
  const points: SnapshotPoint[] = [];
  for (const s of snapshots) {
    if (s.kind !== "pool_snapshot" || s.address !== address) continue;
    const payload = s.payload as {
      pool?: {
        reserveUsd?: number | null;
        volume24hUsd?: number | null;
        txns24hBuys?: number | null;
        txns24hSells?: number | null;
      };
    };
    const pool = payload?.pool as
      | {
          reserveUsd?: number | null;
          volume24hUsd?: number | null;
          priceUsd?: number | null;
          txns24hBuys?: number | null;
          txns24hSells?: number | null;
        }
      | undefined;
    if (!pool) continue;
    points.push({
      observedAt: s.fetchedAt,
      reserveUsd: pool.reserveUsd ?? null,
      volume24hUsd: pool.volume24hUsd ?? null,
      priceUsd: pool.priceUsd ?? null,
      txns24h: txnsOf({
        txns24hBuys: pool.txns24hBuys ?? null,
        txns24hSells: pool.txns24hSells ?? null,
      }),
    });
  }
  return points.sort((a, b) => a.observedAt.localeCompare(b.observedAt));
}

function buildCheckpoint(
  cohortDate: string,
  ageDaysTarget: number,
  members: PoolRecord[],
  snapshots: LocalSnapshot[],
  now: Date,
  thresholdUsd: number,
): CohortCheckpoint {
  const cohortStart = new Date(`${cohortDate}T00:00:00.000Z`).getTime();
  const maturity: CohortCheckpoint["maturity"] =
    now.getTime() - cohortStart >= ageDaysTarget * 86_400_000 ? "matured" : "pending";
  let survived = 0;
  let inactive = 0;
  let insufficient = 0;
  for (const m of members) {
    if (!m.createdOn) {
      insufficient += 1;
      continue;
    }
    const created = new Date(m.createdOn).getTime();
    const targetAt = created + ageDaysTarget * 86_400_000;
    const points = snapshotsOfPool(snapshots, m.address);
    // Earliest snapshot at or after the checkpoint age.
    const point = points.find((p) => new Date(p.observedAt).getTime() >= targetAt);
    if (!point) {
      insufficient += 1;
      continue;
    }
    const { status } = classifyPoolStatus(
      {
        lastSnapshotAt: point.observedAt,
        latestReserveUsd: point.reserveUsd,
        latestVolume24hUsd: point.volume24hUsd,
        latestTxns24h: point.txns24h,
      },
      { survivalThresholdUsd: thresholdUsd, now: new Date(point.observedAt) },
    );
    if (status === "survived") survived += 1;
    else if (status === "inactive") inactive += 1;
    else insufficient += 1;
  }
  const decidable = survived + inactive;
  return {
    ageDays: ageDaysTarget,
    maturity,
    total: members.length,
    survived,
    inactive,
    insufficient,
    survivalRate: decidable === 0 ? null : Math.round((survived / decidable) * 100 * 100) / 100,
  };
}

function buildCreationCohorts(
  records: PoolRecord[],
  snapshots: LocalSnapshot[],
  now: Date,
  thresholdUsd: number,
): CreationCohort[] {
  const byDate = new Map<string, PoolRecord[]>();
  for (const r of records) {
    if (!r.createdOn) continue; // unknown creation date: no cohort, counted in age "unknown"
    const date = r.createdOn.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date)!.push(r);
  }
  return [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([cohortDate, members]) => ({
      cohortDate,
      cohortKind: members.some((m) => m.cohortKind === "prospective")
        ? "prospective"
        : "full-observation",
      total: members.length,
      checkpoints: {
        day1: buildCheckpoint(cohortDate, 1, members, snapshots, now, thresholdUsd),
        day7: buildCheckpoint(cohortDate, 7, members, snapshots, now, thresholdUsd),
        day30: buildCheckpoint(cohortDate, 30, members, snapshots, now, thresholdUsd),
      },
    }));
}

export interface BuildSummaryOptions {
  survivalThresholdUsd?: number;
  now?: Date;
}

/** Aggregate registry + snapshots into the survival summary. */
export function buildSurvivalSummary(
  records: PoolRecord[],
  snapshots: LocalSnapshot[],
  options: BuildSummaryOptions = {},
): SurvivalSummary {
  const threshold = options.survivalThresholdUsd ?? DEFAULT_SURVIVAL_THRESHOLD_USD;
  const now = options.now ?? new Date();
  const poolSnapshots = snapshots.filter((s) => s.kind === "pool_snapshot");
  const firstSeen = records
    .map((r) => r.firstSeenAt)
    .sort()
    .at(0) ?? null;
  const observedTimes = poolSnapshots.map((s) => s.fetchedAt).sort();
  return {
    generatedAt: now.toISOString(),
    observationStartedAt: firstSeen,
    survivalThresholdUsd: threshold,
    dataCoverage: {
      poolsTracked: records.length,
      snapshotsTotal: poolSnapshots.length,
      oldestSnapshotAt: observedTimes.at(0) ?? null,
      newestSnapshotAt: observedTimes.at(-1) ?? null,
    },
    ageBuckets: buildAgeBuckets(records, now),
    byDex: buildByDex(records),
    creationCohorts: buildCreationCohorts(records, poolSnapshots, now, threshold),
    note:
      "Prospective observation only: PoolSignal started collecting snapshots on " +
      (firstSeen ? firstSeen.slice(0, 10) : "—") +
      ". Cohorts created before that date do not exist in this data, and checkpoints " +
      "marked pending are not yet observable — no historical survival is claimed. " +
      "A pool labelled missing was simply not detected recently (inactive, " +
      "delisted, or migrated); that is not evidence of a rug pull.",
  };
}

/** Full snapshot history of one pool, newest first, with per-point status. */
export function buildPoolHistory(
  record: PoolRecord,
  snapshots: LocalSnapshot[],
  options: BuildSummaryOptions = {},
): PoolHistory {
  const threshold = options.survivalThresholdUsd ?? DEFAULT_SURVIVAL_THRESHOLD_USD;
  const points: PoolHistoryPoint[] = snapshotsOfPool(snapshots, record.address)
    .reverse()
    .map((p) => {
      const { status } = classifyPoolStatus(
        {
          lastSnapshotAt: p.observedAt,
          latestReserveUsd: p.reserveUsd,
          latestVolume24hUsd: p.volume24hUsd,
          latestTxns24h: p.txns24h,
        },
        { survivalThresholdUsd: threshold, now: new Date(p.observedAt) },
      );
      return {
        observedAt: p.observedAt,
        source: "pool_snapshot",
        reserveUsd: p.reserveUsd,
        volume24hUsd: p.volume24hUsd,
        txns24h: p.txns24h,
        priceUsd: p.priceUsd,
        ageDaysAtSnapshot: ageDays(record.createdOn, new Date(p.observedAt)),
        statusAtSnapshot: status,
      };
    });
  return { record, points, snapshotsTotal: points.length };
}
