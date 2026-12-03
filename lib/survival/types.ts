// PoolSignal — Liquidity Survival types (Phase 2).
//
// Four timestamps describe a pool and MUST NOT be conflated:
//   createdOn    — pool_created_at from CoinGecko (when the pool launched)
//   firstSeenAt  — first time PoolSignal discovered the pool
//   observedAt   — fetchedAt of one snapshot (when WE observed it)
//   lastTradeAt  — block_timestamp of the pool's latest trade (CoinGecko
//                  trades endpoint; null until that endpoint is polled)
//
// A pool whose history since launch we did NOT observe is a "prospective"
// observation cohort: we can only report survival from firstSeenAt onward,
// never claim a 30-day history we do not have.

export type PoolStatus = "survived" | "inactive" | "insufficient" | "missing";

/** Age bucket of a pool at evaluation time (from createdOn). */
export type AgeBucket = "0-1d" | "1-7d" | "7-30d" | "30d+" | "unknown";

/**
 * How much of the pool's life PoolSignal actually observed.
 * "full-observation": discovered within 1 hour of creation — we saw it
 *   from (almost) launch.
 * "prospective": discovered later, or createdOn unknown — survival is only
 *   measured from firstSeenAt onward; earlier history is NOT claimed.
 */
export type CohortKind = "full-observation" | "prospective";

/** One tracked pool in the local registry (data/pool-registry.json). */
export interface PoolRecord {
  address: string;
  name: string;
  dexId: string;
  baseTokenId: string;
  quoteTokenId: string;
  /** pool_created_at from CoinGecko; null when the source omits it. */
  createdOn: string | null;
  firstSeenAt: string;
  /** observedAt (fetchedAt) of the latest snapshot, or null if never snapshotted. */
  lastSnapshotAt: string | null;
  /** Latest observedAt where the pool showed activity (txns or volume > 0). */
  lastActiveAt: string | null;
  /** Latest trade block_timestamp from the trades endpoint (null until polled). */
  lastTradeAt: string | null;
  latestReserveUsd: number | null;
  latestVolume24hUsd: number | null;
  /** buys + sells in the last 24h at the latest snapshot. */
  latestTxns24h: number | null;
  snapshotCount: number;
  cohortKind: CohortKind;
  status: PoolStatus;
  statusReason: string | null;
  statusUpdatedAt: string | null;
}

export interface AgeBucketSummary {
  bucket: AgeBucket;
  total: number;
  survived: number;
  inactive: number;
  insufficient: number;
  missing: number;
  /** SurvivalRate = survived / (survived + inactive) * 100; null when no pool is decidable. */
  survivalRate: number | null;
  medianReserveUsd: number | null;
}

export interface DexSummary {
  dexId: string;
  total: number;
  survived: number;
  inactive: number;
  insufficient: number;
  missing: number;
  survivalRate: number | null;
  medianReserveUsd: number | null;
}

/** One checkpoint (1d / 7d / 30d) of a creation-date cohort. */
export interface CohortCheckpoint {
  ageDays: number;
  /** "matured" once the cohort is old enough for this checkpoint; "pending" before that. */
  maturity: "matured" | "pending";
  total: number;
  survived: number;
  inactive: number;
  insufficient: number;
  /** Null when no pool in the cohort has a decidable status at this age. */
  survivalRate: number | null;
}

/** Pools that share a creation (UTC) date, with 1/7/30-day checkpoints. */
export interface CreationCohort {
  cohortDate: string; // YYYY-MM-DD (UTC) of createdOn
  cohortKind: CohortKind; // "prospective" when any member missed early life
  total: number;
  checkpoints: {
    day1: CohortCheckpoint;
    day7: CohortCheckpoint;
    day30: CohortCheckpoint;
  };
}

export interface SurvivalSummary {
  generatedAt: string;
  /** Earliest firstSeenAt across tracked pools — observation starts here, not earlier. */
  observationStartedAt: string | null;
  /** Reserve USD a pool must hold to count as "alive". */
  survivalThresholdUsd: number;
  dataCoverage: {
    poolsTracked: number;
    snapshotsTotal: number;
    oldestSnapshotAt: string | null;
    newestSnapshotAt: string | null;
  };
  ageBuckets: AgeBucketSummary[];
  byDex: DexSummary[];
  creationCohorts: CreationCohort[];
  /** Honest data caveat shown in the API and the UI. */
  note: string;
}

/** One snapshot of a pool in its history, with its status at that moment. */
export interface PoolHistoryPoint {
  observedAt: string;
  source: string;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  txns24h: number | null;
  priceUsd: number | null;
  /** Pool age (days) at this snapshot, from createdOn; null when unknown. */
  ageDaysAtSnapshot: number | null;
  statusAtSnapshot: PoolStatus;
}

export interface PoolHistory {
  record: PoolRecord;
  points: PoolHistoryPoint[];
  snapshotsTotal: number;
}
