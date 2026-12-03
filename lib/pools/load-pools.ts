// Shared pool-listing loader for API routes and pages.
// Live first (Pro key when configured); on rate-limit / network failure,
// fall back to clearly-labelled mock data so the app still renders.
//
// Scoring (v1.1.0, Phase 5a): every pool is scored against ONE canonical
// peer group — the full result page of the fixed discovery query
// (megafilter page 1, newest first, Solana only) — via
// lib/analytics/score-service.ts. The group is built from the FULL page
// before slicing to the display limit, so Command Center (limit 10),
// Discover (limit 20) and the API (?limit=N) show identical scores for
// the same pool. See docs/score-consistency-audit.md.

import {
  getFilteredPools,
  getNewPools,
  getTrendingPools,
  normalizePool,
  type NormalizedPool,
} from "@/lib/coingecko/adapter";
import { isCoinGeckoRateLimit } from "@/lib/api/response";
import { MOCK_POOLS, MOCK_SOURCE } from "@/lib/mock/pools";
import {
  buildPeerGroup,
  emptyPeerGroup,
  scoreManyCanonical,
  utcMinuteBucket,
  type CanonicalPeerGroup,
} from "@/lib/analytics/score-service";

export interface ScoredPool {
  pool: NormalizedPool;
  scores: ReturnType<typeof scoreManyCanonical>[number]["scores"];
}

export interface PoolListLoad {
  pools: ScoredPool[];
  dataKind: "live" | "mock";
  source: string;
  fetchedAt: string;
  fallbackReason?: string;
  /** Canonical peer group every score in this load was computed against. */
  peerGroup: CanonicalPeerGroup;
}

// In-process cache: one canonical peer group per UTC-minute bucket.
// Detail routes reuse the list's group when they run in the same minute,
// so list and detail agree without an extra discovery call. Serverless
// instances each hold their own cache; the group id (query + bucket +
// member hash) makes any cross-instance difference visible, not silent.
let cachedGroup: { bucket: string; group: CanonicalPeerGroup } | null = null;
let cachedGroupPromise: { bucket: string; promise: Promise<CanonicalPeerGroup> } | null = null;

/**
 * Fetch the canonical discovery page once per UTC-minute bucket and build
 * the peer group from it. Concurrent callers in the same bucket share one
 * in-flight fetch. Throws on rate limit; other megafilter failures fall
 * back to the public new_pools endpoint (same "newest pools" cohort).
 */
export async function getCanonicalPeerGroup(now = new Date()): Promise<CanonicalPeerGroup> {
  const bucket = utcMinuteBucket(now.toISOString());
  if (cachedGroup && cachedGroup.bucket === bucket) return cachedGroup.group;
  if (cachedGroupPromise && cachedGroupPromise.bucket === bucket) {
    return cachedGroupPromise.promise;
  }
  const promise = (async (): Promise<CanonicalPeerGroup> => {
    let result;
    try {
      result = await getFilteredPools({ page: 1, sort: "pool_created_at_desc" });
    } catch (err) {
      if (isCoinGeckoRateLimit(err)) throw err;
      result = await getNewPools(1);
    }
    const pools = result.data.data.map((p) =>
      normalizePool(p, result.source, result.fetchedAt),
    );
    const group = buildPeerGroup(pools, result.fetchedAt, "megafilter");
    cachedGroup = { bucket, group };
    return group;
  })();
  cachedGroupPromise = { bucket, promise };
  // A failed fetch must not poison the cache for the rest of the minute.
  void promise.catch(() => {
    if (cachedGroupPromise?.promise === promise) cachedGroupPromise = null;
  });
  return promise;
}

/** Peer group for the labelled-mock fallback (same shape, query "mock"). */
function mockPeerGroup(fetchedAt: string): CanonicalPeerGroup {
  return buildPeerGroup(MOCK_POOLS, fetchedAt, "mock");
}

function scoreList(
  pools: NormalizedPool[],
  peerGroup: CanonicalPeerGroup,
  now: Date,
): ScoredPool[] {
  return scoreManyCanonical(pools, peerGroup, {
    now,
    sourceKind: pools[0]?.source === MOCK_SOURCE ? "mock" : "live",
  });
}

export async function loadNewPools(limit = 20): Promise<PoolListLoad> {
  const now = new Date();
  const fetchedAt = now.toISOString();
  try {
    // Megafilter (Analyst) gives newest pools with filters; fall back to
    // new_pools (public) if megafilter is unavailable on the current plan.
    let result;
    try {
      result = await getFilteredPools({ page: 1, sort: "pool_created_at_desc" });
    } catch (err) {
      if (isCoinGeckoRateLimit(err)) throw err;
      result = await getNewPools(1);
    }
    const fullPage = result.data.data.map((p) =>
      normalizePool(p, result.source, result.fetchedAt),
    );
    // Peer group from the FULL page, before slicing to the display limit.
    const peerGroup = buildPeerGroup(fullPage, result.fetchedAt, "megafilter");
    cachedGroup = { bucket: peerGroup.bucket, group: peerGroup };
    const scored = scoreList(fullPage, peerGroup, now);
    return {
      pools: scored.slice(0, limit),
      dataKind: "live",
      source: result.source,
      fetchedAt: result.fetchedAt,
      peerGroup,
    };
  } catch (err) {
    if (isCoinGeckoRateLimit(err)) {
      const peerGroup = mockPeerGroup(fetchedAt);
      return {
        pools: scoreList(MOCK_POOLS, peerGroup, now).slice(0, limit),
        dataKind: "mock",
        source: MOCK_SOURCE,
        fetchedAt,
        fallbackReason: "CoinGecko rate limit (429) — serving labelled mock data",
        peerGroup,
      };
    }
    throw err;
  }
}

export async function loadTrendingPools(limit = 10): Promise<PoolListLoad> {
  const now = new Date();
  const fetchedAt = now.toISOString();
  try {
    const result = await getTrendingPools();
    const pools = result.data.data
      .slice(0, limit)
      .map((p) => normalizePool(p, result.source, result.fetchedAt));
    // Trending pools are scored against the SAME canonical new-pools peer
    // group as everything else — never against the 5-pool trending set.
    let peerGroup: CanonicalPeerGroup;
    try {
      peerGroup = await getCanonicalPeerGroup(now);
    } catch {
      peerGroup = emptyPeerGroup(result.fetchedAt);
    }
    return {
      pools: scoreList(pools, peerGroup, now),
      dataKind: "live",
      source: result.source,
      fetchedAt: result.fetchedAt,
      peerGroup,
    };
  } catch (err) {
    if (isCoinGeckoRateLimit(err)) {
      const peerGroup = mockPeerGroup(fetchedAt);
      return {
        pools: scoreList(MOCK_POOLS, peerGroup, now).slice(0, limit),
        dataKind: "mock",
        source: MOCK_SOURCE,
        fetchedAt,
        fallbackReason: "CoinGecko rate limit (429) — serving labelled mock data",
        peerGroup,
      };
    }
    throw err;
  }
}
