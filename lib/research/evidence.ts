// PoolSignal — evidence builder (Phase 3).
//
// The evidence store is the ONLY data the research agents may read.
// It is assembled from: the tracked-pool registry, local snapshots,
// a live CoinGecko detail fetch (which also registers an untracked pool,
// exactly like the history route), hourly OHLCV, and the Analytics
// Engine scores. No other numbers exist for the agents.

import {
  getPool,
  getPoolOHLCV,
  normalizePool,
  parseOhlcvRows,
  type NormalizedPool,
} from "../coingecko/adapter";
import { emptyPeerGroup, scorePoolCanonical } from "../analytics/score-service";
import { computeTurnover } from "../analytics/vqs";
import { getCanonicalPeerGroup } from "../pools/load-pools";
import {
  ageBucket,
  buildSurvivalSummary,
  classifyPoolStatus,
  DEFAULT_SURVIVAL_THRESHOLD_USD,
} from "../survival/cohorts";
import { loadRegistry, registerPool, saveRegistry } from "../survival/registry";
import {
  appendSnapshot,
  readAllSnapshots,
  readSnapshotsByAddress,
} from "../store/local-snapshots";
import type { EvidenceBundle, EvidenceFact } from "./types";

const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isPoolAddress(value: string): boolean {
  return SOLANA_ADDRESS_RE.test(value);
}

function fact(
  id: string,
  label: string,
  value: number | null,
  unit: string,
  source: string,
  fetchedAt: string,
): EvidenceFact {
  return { id, label, value, unit, source, fetchedAt };
}

/**
 * Build the evidence bundle for one pool.
 * Live-fetches the pool when it is not tracked yet (registering it, so
 * firstSeenAt is "now" — no history is claimed before this moment).
 * OHLCV is best-effort: when it fails, ACS and volume-trend facts are
 * null, and the agents say "insufficient data" instead of guessing.
 */
export async function buildEvidenceBundle(
  address: string,
  now = new Date(),
): Promise<EvidenceBundle> {
  if (!isPoolAddress(address)) {
    throw new Error("address must be a valid Solana pool address");
  }
  const registry = await loadRegistry();
  let record = registry[address];
  let livePool: NormalizedPool | null = null;
  let liveSource = "";
  let liveFetchedAt = "";

  if (!record) {
    const res = await getPool(address);
    livePool = normalizePool(res.data.data, res.source, res.fetchedAt);
    liveSource = res.source;
    liveFetchedAt = res.fetchedAt;
    const { record: fresh } = registerPool(registry, livePool, now.toISOString());
    record = fresh;
    await saveRegistry(registry);
  }

  const snapshots = await readSnapshotsByAddress(address, 100);
  const allSnapshots = await readAllSnapshots();

  // Latest observed pool state: prefer the newest snapshot payload, else live.
  let pool: NormalizedPool;
  let poolSource: string;
  let poolFetchedAt: string;
  const latestSnap = snapshots[0];
  const snapPool = latestSnap?.payload as { pool?: NormalizedPool } | undefined;
  if (snapPool?.pool) {
    pool = snapPool.pool;
    poolSource = latestSnap.source;
    poolFetchedAt = latestSnap.fetchedAt;
  } else if (livePool) {
    pool = livePool;
    poolSource = liveSource;
    poolFetchedAt = liveFetchedAt;
  } else {
    const res = await getPool(address);
    pool = normalizePool(res.data.data, res.source, res.fetchedAt);
    poolSource = res.source;
    poolFetchedAt = res.fetchedAt;
    // Seed one snapshot so this research run is itself traceable.
    // Scored against the canonical peer group (v1.1.0) like every other
    // path — the old code scored with no peers at all (VQS null).
    let seedGroup;
    try {
      seedGroup = await getCanonicalPeerGroup();
    } catch {
      seedGroup = emptyPeerGroup(pool.fetchedAt);
    }
    const scores = scorePoolCanonical(pool, seedGroup, { sourceKind: "live" });
    await appendSnapshot({
      kind: "pool_snapshot",
      address: pool.address,
      fetchedAt: pool.fetchedAt,
      source: res.source,
      payload: { pool, scores },
    });
  }

  // Hourly OHLCV (last 24h) for activity consistency + volume trend.
  let hourlyVolumesUsd: number[] = [];
  let ohlcvPresent = 0;
  try {
    const ohlcv = await getPoolOHLCV(address, "hour", 1, 24);
    const points = parseOhlcvRows(
      ohlcv.data.data.attributes.ohlcv_list ?? [],
    );
    hourlyVolumesUsd = points.map((p) => p.volumeUsd);
    ohlcvPresent = points.length;
  } catch {
    hourlyVolumesUsd = [];
    ohlcvPresent = 0;
  }

  // Peer group: the SAME canonical discovery cohort every other path
  // uses (v1.1.0). Before, research scored against all *tracked* pools in
  // the local registry — a third, different peer set — so research MQS/VQS
  // disagreed with Discover and detail for the same pool.
  let peerGroup;
  try {
    peerGroup = await getCanonicalPeerGroup();
  } catch {
    peerGroup = emptyPeerGroup(poolFetchedAt);
  }

  // Reserve change over the observed snapshots (null with < 2 points).
  let reserveChange24hPct: number | null = null;
  if (snapshots.length >= 2) {
    const newest = (snapshots[0].payload as { pool?: NormalizedPool })?.pool
      ?.reserveUsd;
    const oldest = (
      snapshots[snapshots.length - 1].payload as { pool?: NormalizedPool }
    )?.pool?.reserveUsd;
    if (newest !== undefined && newest !== null && oldest && oldest > 0) {
      reserveChange24hPct = ((newest - oldest) / oldest) * 100;
    }
  }

  const scores = scorePoolCanonical(pool, peerGroup, {
    hourlyVolumesUsd,
    ohlcvPointsPresent: ohlcvPresent,
    ohlcvPointsRequested: 24,
    reserveChange24hPct,
    sourceKind: "live",
  });

  // Survival context from the Phase 2 summary.
  const records = Object.values(registry);
  const summary = buildSurvivalSummary(records, allSnapshots, { now });
  const bucket = ageBucket(record.createdOn, now);
  const bucketSummary = summary.ageBuckets.find((b) => b.bucket === bucket);
  const dexSummary = summary.byDex.find((d) => d.dexId === record.dexId);
  const { status, reason } = classifyPoolStatus(
    {
      lastSnapshotAt: record.lastSnapshotAt,
      latestReserveUsd: record.latestReserveUsd,
      latestVolume24hUsd: record.latestVolume24hUsd,
      latestTxns24h: record.latestTxns24h,
    },
    { now },
  );

  const ageDays =
    record.createdOn === null
      ? null
      : Math.max(
          0,
          (now.getTime() - new Date(record.createdOn).getTime()) / 86_400_000,
        );
  const txns24h =
    (pool.txns24hBuys ?? 0) + (pool.txns24hSells ?? 0);
  const txnsKnown = pool.txns24hBuys !== null || pool.txns24hSells !== null;
  const turnover = computeTurnover(pool.volume24hUsd, pool.reserveUsd);
  const periodStart = record.firstSeenAt;
  const periodEnd = poolFetchedAt;
  const period = `${periodStart} → ${periodEnd}`;

  const facts: EvidenceFact[] = [
    fact("reserve_usd", "Pool reserve (USD)", pool.reserveUsd, "USD", poolSource, poolFetchedAt),
    fact("volume_24h_usd", "Volume last 24h (USD)", pool.volume24hUsd, "USD", poolSource, poolFetchedAt),
    fact("txns_24h", "Transactions last 24h", txnsKnown ? txns24h : null, "txns", poolSource, poolFetchedAt),
    fact("price_usd", "Base token price (USD)", pool.priceUsd, "USD", poolSource, poolFetchedAt),
    fact("price_change_24h_pct", "Price change last 24h", pool.priceChange24hPct, "%", poolSource, poolFetchedAt),
    fact("price_change_1h_pct", "Price change last 1h", pool.priceChange1hPct, "%", poolSource, poolFetchedAt),
    fact("fdv_usd", "Fully diluted valuation (USD)", pool.fdvUsd, "USD", poolSource, poolFetchedAt),
    fact("turnover_24h", "Volume / reserve (24h turnover)", turnover, "x", "poolsignal:analytics", scores.calculated_at),
    fact("reserve_change_pct", "Reserve change over observed snapshots", reserveChange24hPct, "%", "poolsignal:survival", scores.calculated_at),
    fact("lhs", "Liquidity Health Score", scores.lhs.value, "0-100", "poolsignal:analytics", scores.calculated_at),
    fact("vqs", "Volume Quality Score", scores.vqs.value, "0-100", "poolsignal:analytics", scores.calculated_at),
    fact("acs", "Activity Consistency Score", scores.acs.value, "0-100", "poolsignal:analytics", scores.calculated_at),
    fact("hype_gap", "Hype Gap (momentum minus liquidity confirmation)", scores.hypeGap.value, "-100..100", "poolsignal:analytics", scores.calculated_at),
    fact("mqs", "Market Quality Score", scores.mqs.value, "0-100", "poolsignal:analytics", scores.calculated_at),
    fact("dc", "Data Confidence", scores.dc.value, "0-100", "poolsignal:analytics", scores.calculated_at),
    fact("pool_age_days", "Pool age", ageDays === null ? null : Math.round(ageDays * 10) / 10, "days", poolSource, poolFetchedAt),
    fact("snapshot_count", "Snapshots observed for this pool", snapshots.length, "snapshots", "poolsignal:survival", periodEnd),
    fact("survival_threshold_usd", "Survival reserve threshold", DEFAULT_SURVIVAL_THRESHOLD_USD, "USD", "poolsignal:survival", scores.calculated_at),
    fact("bucket_survival_rate", "Survival rate of this pool's age bucket", bucketSummary?.survivalRate ?? null, "%", "poolsignal:survival", summary.generatedAt),
    fact("dex_survival_rate", "Survival rate on this DEX", dexSummary?.survivalRate ?? null, "%", "poolsignal:survival", summary.generatedAt),
    fact("bucket_median_reserve_usd", "Median reserve in this pool's age bucket", bucketSummary?.medianReserveUsd ?? null, "USD", "poolsignal:survival", summary.generatedAt),
    fact("bucket_total_pools", "Pools in this pool's age bucket", bucketSummary?.total ?? null, "pools", "poolsignal:survival", summary.generatedAt),
    fact("bucket_survived_pools", "Survived pools in this pool's age bucket", bucketSummary?.survived ?? null, "pools", "poolsignal:survival", summary.generatedAt),
    fact("bucket_inactive_pools", "Inactive pools in this pool's age bucket", bucketSummary?.inactive ?? null, "pools", "poolsignal:survival", summary.generatedAt),
    fact("ohlcv_points", "Hourly OHLCV points available (of 24 requested)", ohlcvPresent, "points", `/onchain/networks/solana/pools/${address}/ohlcv/hour`, poolFetchedAt),
  ];

  return {
    poolAddress: address,
    poolName: pool.name,
    dexId: pool.dexId,
    period,
    periodStart,
    periodEnd,
    facts,
    scores: {
      lhs: scores.lhs.value,
      vqs: scores.vqs.value,
      acs: scores.acs.value,
      hypeGap: scores.hypeGap.value,
      mqs: scores.mqs.value,
      dc: scores.dc.value,
      formulaVersion: scores.formula_version,
      calculatedAt: scores.calculated_at,
    },
    survival: {
      status,
      statusReason: reason,
      cohortKind: record.cohortKind,
      ageDays,
      ageBucket: bucket,
      bucketSurvivalRate: bucketSummary?.survivalRate ?? null,
      dexSurvivalRate: dexSummary?.survivalRate ?? null,
      medianReserveUsdBucket: bucketSummary?.medianReserveUsd ?? null,
    },
    snapshotsTotal: snapshots.length,
    observationStartedAt: summary.observationStartedAt,
    dataKind: "live",
  };
}

/** Look up one fact by id (null when the fact is missing or valueless). */
export function factValue(bundle: EvidenceBundle, id: string): number | null {
  return bundle.facts.find((f) => f.id === id)?.value ?? null;
}

/** Source string for a fact id (used as the finding's source). */
export function factSource(bundle: EvidenceBundle, id: string): string {
  return bundle.facts.find((f) => f.id === id)?.source ?? "poolsignal:research";
}
