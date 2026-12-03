// Shared pool-listing loader for API routes and pages.
// Live first (Pro key when configured); on rate-limit / network failure,
// fall back to clearly-labelled mock data so the app still renders.

import {
  getFilteredPools,
  getNewPools,
  getTrendingPools,
  normalizePool,
  type NormalizedPool,
} from "@/lib/coingecko/adapter";
import { isCoinGeckoRateLimit } from "@/lib/api/response";
import { MOCK_POOLS, MOCK_SOURCE } from "@/lib/mock/pools";
import { scorePool } from "@/lib/analytics";
import { computeTurnover } from "@/lib/analytics/vqs";

export interface ScoredPool {
  pool: NormalizedPool;
  scores: ReturnType<typeof scorePool>;
}

export interface PoolListLoad {
  pools: ScoredPool[];
  dataKind: "live" | "mock";
  source: string;
  fetchedAt: string;
  fallbackReason?: string;
}

function scoreAll(pools: NormalizedPool[]): ScoredPool[] {
  const turnovers = pools
    .map((p) => computeTurnover(p.volume24hUsd, p.reserveUsd))
    .filter((t): t is number => t !== null);
  return pools.map((pool) => ({
    pool,
    scores: scorePool(pool, { peerTurnovers: turnovers, sourceKind: pool.source === MOCK_SOURCE ? "mock" : "live" }),
  }));
}

export async function loadNewPools(limit = 20): Promise<PoolListLoad> {
  const fetchedAt = new Date().toISOString();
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
    const pools = result.data.data
      .slice(0, limit)
      .map((p) => normalizePool(p, result.source, result.fetchedAt));
    return {
      pools: scoreAll(pools),
      dataKind: "live",
      source: result.source,
      fetchedAt: result.fetchedAt,
    };
  } catch (err) {
    if (isCoinGeckoRateLimit(err)) {
      return {
        pools: scoreAll(MOCK_POOLS.slice(0, limit)),
        dataKind: "mock",
        source: MOCK_SOURCE,
        fetchedAt,
        fallbackReason: "CoinGecko rate limit (429) — serving labelled mock data",
      };
    }
    throw err;
  }
}

export async function loadTrendingPools(limit = 10): Promise<PoolListLoad> {
  const fetchedAt = new Date().toISOString();
  try {
    const result = await getTrendingPools();
    const pools = result.data.data
      .slice(0, limit)
      .map((p) => normalizePool(p, result.source, result.fetchedAt));
    return {
      pools: scoreAll(pools),
      dataKind: "live",
      source: result.source,
      fetchedAt: result.fetchedAt,
    };
  } catch (err) {
    if (isCoinGeckoRateLimit(err)) {
      return {
        pools: scoreAll(MOCK_POOLS.slice(0, limit)),
        dataKind: "mock",
        source: MOCK_SOURCE,
        fetchedAt,
        fallbackReason: "CoinGecko rate limit (429) — serving labelled mock data",
      };
    }
    throw err;
  }
}
