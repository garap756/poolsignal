// PoolSignal — CoinGecko adapter (SERVER-ONLY).
// Never import this module from client components. The API key (when set)
// lives only in process.env on the server and is never sent to the
// frontend, never logged, and never placed in a URL.
//
// Endpoints used (CoinGecko API v3, Onchain):
//   GET /onchain/networks/solana/new_pools        (public)
//   GET /onchain/networks/solana/trending_pools   (public)
//   GET /onchain/networks/solana/pools/{address}  (public)
//   GET /onchain/networks/solana/pools/{address}/ohlcv/{timeframe} (public)
//   GET /onchain/simple/networks/solana/token_price/{addresses} (public)
//   GET /onchain/pools/megafilter?page=1&networks=solana (Analyst plan only, GET)

import {
  COINGECKO_PRO_BASE_URL,
  COINGECKO_PUBLIC_BASE_URL,
  type CoinGeckoError,
  type CoinGeckoPool,
  type OhlcvPoint,
  type PoolListResponse,
  type TokenPrice,
  createCoinGeckoError,
} from "./types";

if (typeof window !== "undefined") {
  throw new Error("lib/coingecko/adapter is server-only and must never run in the browser.");
}

export const SOLANA_NETWORK_ID = "solana";

export interface CoinGeckoClientConfig {
  baseUrl: string;
  hasApiKey: boolean;
  /** "public" when no key is set, "pro" when COINGECKO_API_KEY is set. */
  plan: "public" | "pro";
}

export function getCoinGeckoConfig(): CoinGeckoClientConfig {
  const apiKey = process.env.COINGECKO_API_KEY;
  const envBase = process.env.COINGECKO_API_BASE_URL;
  if (apiKey) {
    return {
      baseUrl: envBase ?? COINGECKO_PRO_BASE_URL,
      hasApiKey: true,
      plan: "pro",
    };
  }
  return {
    baseUrl: envBase ?? COINGECKO_PUBLIC_BASE_URL,
    hasApiKey: false,
    plan: "public",
  };
}

export interface RequestResult<T> {
  data: T;
  /** Full source endpoint path that produced this data (no key, no query secrets). */
  source: string;
  fetchedAt: string;
  status: number;
  /** True when the response came from the CoinGecko API (not mock). */
  live: true;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<RequestResult<T>> {
  const config = getCoinGeckoConfig();
  const url = `${config.baseUrl}${path}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  const apiKey = process.env.COINGECKO_API_KEY;
  if (apiKey) headers["x-cg-pro-api-key"] = apiKey;

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, next: { revalidate: 0 } });
  } catch (cause) {
    const err = new Error(
      `CoinGecko request failed (network): ${cause instanceof Error ? cause.message : "unknown"}`,
    ) as CoinGeckoError;
    err.status = 502;
    throw err;
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw createCoinGeckoError(res.status, body.slice(0, 500));
  }

  const data = (await res.json()) as T;
  return {
    data,
    source: path,
    fetchedAt: new Date().toISOString(),
    status: res.status,
    live: true,
  };
}

function toNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Newest pools on Solana, most recent first. Public endpoint. */
export async function getNewPools(
  page = 1,
): Promise<RequestResult<PoolListResponse>> {
  return requestJson<PoolListResponse>(
    `/onchain/networks/${SOLANA_NETWORK_ID}/new_pools?page=${page}`,
  );
}

/** Trending pools on Solana. Public endpoint. */
export async function getTrendingPools(): Promise<RequestResult<PoolListResponse>> {
  return requestJson<PoolListResponse>(
    `/onchain/networks/${SOLANA_NETWORK_ID}/trending_pools`,
  );
}

export interface MegafilterParams {
  page?: number;
  sort?: string;
  dexes?: string[];
  reserveInUsdMin?: number;
  fdvUsdMin?: number;
  volume24hUsdMin?: number;
}

/**
 * Megafilter — filtered pool search. ANALYST PLAN ONLY (GET).
 * Correct path: /onchain/pools/megafilter?page=N&networks=solana
 * On the public (no-key) plan CoinGecko returns 401/403; callers must
 * handle that and fall back to new_pools / trending_pools.
 */
export async function getFilteredPools(
  params: MegafilterParams = {},
): Promise<RequestResult<PoolListResponse>> {
  const query = new URLSearchParams({
    page: String(params.page ?? 1),
    networks: SOLANA_NETWORK_ID,
    sort: params.sort ?? "pool_created_at_desc",
  });
  if (params.dexes?.length) query.set("dexes", params.dexes.join(","));
  if (params.reserveInUsdMin !== undefined) {
    query.set("reserve_in_usd_min", String(params.reserveInUsdMin));
  }
  if (params.fdvUsdMin !== undefined) query.set("fdv_usd_min", String(params.fdvUsdMin));
  if (params.volume24hUsdMin !== undefined) {
    query.set("h24_volume_usd_min", String(params.volume24hUsdMin));
  }
  return requestJson<PoolListResponse>(`/onchain/pools/megafilter?${query.toString()}`);
}

/** Single pool by address. Public endpoint. */
export async function getPool(
  address: string,
): Promise<RequestResult<{ data: CoinGeckoPool }>> {
  return requestJson<{ data: CoinGeckoPool }>(
    `/onchain/networks/${SOLANA_NETWORK_ID}/pools/${encodeURIComponent(address)}`,
  );
}

/**
 * Pool OHLCV. Public endpoint.
 * timeframe: "minute" | "hour" | "day". aggregate: 1, limit: up to 1000.
 * Response rows: [timestamp, open, high, low, close, volume_usd].
 */
export async function getPoolOHLCV(
  address: string,
  timeframe: "minute" | "hour" | "day" = "hour",
  aggregate = 1,
  limit = 100,
): Promise<RequestResult<{ data: { attributes: { ohlcv_list: number[][] } } }>> {
  return requestJson(
    `/onchain/networks/${SOLANA_NETWORK_ID}/pools/${encodeURIComponent(address)}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd`,
  );
}

/** Parse raw OHLCV rows into typed points. */
export function parseOhlcvRows(rows: number[][]): OhlcvPoint[] {
  return rows
    .filter((r) => Array.isArray(r) && r.length >= 6)
    .map((r) => ({
      timestamp: r[0],
      open: r[1],
      high: r[2],
      low: r[3],
      close: r[4],
      volumeUsd: r[5],
    }));
}

export interface PoolTrade {
  blockTimestamp: string | null;
  txHash: string | null;
  tradeType: string | null;
}

/**
 * Latest trades of a pool (newest first). Used by the Phase 2 collector
 * ONLY to fill `last_trade_at` on a rotating subset of tracked pools —
 * never for scoring, and never required for a run to succeed.
 * Response rows carry attributes.block_timestamp (ISO) and tx_hash.
 */
export async function getPoolTrades(
  address: string,
  limit = 1,
): Promise<RequestResult<{ data: Array<{ attributes: { block_timestamp?: string; tx_hash?: string; kind?: string } }> }>> {
  return requestJson(
    `/onchain/networks/${SOLANA_NETWORK_ID}/pools/${encodeURIComponent(address)}/trades?limit=${limit}`,
  );
}

/** Block timestamp of the pool's latest trade, or null when unavailable. */
export async function getLatestTradeTimestamp(address: string): Promise<string | null> {
  const res = await getPoolTrades(address, 1);
  const first = res.data.data?.[0];
  const ts = first?.attributes?.block_timestamp ?? null;
  if (!ts || Number.isNaN(new Date(ts).getTime())) return null;
  return ts;
}

/** Simple token price by address. Public endpoint. */export async function getTokenPrice(
  address: string,
): Promise<RequestResult<TokenPrice>> {
  const result = await requestJson<Record<string, { usd: number; usd_24h_change?: number }>>(
    `/onchain/simple/networks/${SOLANA_NETWORK_ID}/token_price/${encodeURIComponent(address)}`,
  );
  const entry = result.data[address.toLowerCase()] ?? result.data[address];
  return {
    data: {
      address,
      usd: entry?.usd ?? null,
      usd24hChange: entry?.usd_24h_change ?? null,
      fetchedAt: result.fetchedAt,
    },
    source: result.source,
    fetchedAt: result.fetchedAt,
    status: result.status,
    live: true,
  };
}

/** Minimal normalized view of a pool used by the analytics engine and UI. */
export interface NormalizedPool {
  address: string;
  name: string;
  dexId: string;
  baseTokenId: string;
  quoteTokenId: string;
  poolCreatedAt: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  priceChange1hPct: number | null;
  txns24hBuys: number | null;
  txns24hSells: number | null;
  source: string;
  fetchedAt: string;
}

export function normalizePool(pool: CoinGeckoPool, source: string, fetchedAt: string): NormalizedPool {
  const a = pool.attributes;
  return {
    address: a.address,
    name: a.name,
    dexId: pool.relationships?.dex?.data?.id ?? "unknown",
    baseTokenId: pool.relationships?.base_token?.data?.id ?? "unknown",
    quoteTokenId: pool.relationships?.quote_token?.data?.id ?? "unknown",
    poolCreatedAt: a.pool_created_at,
    priceUsd: toNumber(a.base_token_price_usd),
    fdvUsd: toNumber(a.fdv_usd),
    marketCapUsd: toNumber(a.market_cap_usd),
    reserveUsd: toNumber(a.reserve_in_usd),
    volume24hUsd: toNumber(a.volume_usd?.h24),
    priceChange24hPct: toNumber(a.price_change_percentage?.h24),
    priceChange1hPct: toNumber(a.price_change_percentage?.h1),
    txns24hBuys: a.transactions?.h24?.buys ?? null,
    txns24hSells: a.transactions?.h24?.sells ?? null,
    source,
    fetchedAt,
  };
}
