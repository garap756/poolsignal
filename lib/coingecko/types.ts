// PoolSignal — CoinGecko adapter (SERVER-ONLY).
// Never import this module from client components. The API key (when set)
// lives only in process.env on the server and is never sent to the
// frontend, never logged, and never placed in a URL.

export const COINGECKO_PUBLIC_BASE_URL = "https://api.coingecko.com/api/v3";
export const COINGECKO_PRO_BASE_URL = "https://pro-api.coingecko.com/api/v3";

export type CoinGeckoSource = "live" | "mock";

export interface CoinGeckoError extends Error {
  status: number;
  body?: string;
}

export function createCoinGeckoError(status: number, body?: string): CoinGeckoError {
  const err = new Error(`CoinGecko API error: HTTP ${status}`) as CoinGeckoError;
  err.status = status;
  err.body = body;
  return err;
}

export interface PoolAttributes {
  base_token_price_usd: string | null;
  base_token_price_native_currency: string | null;
  quote_token_price_usd: string | null;
  base_token_price_quote_token: string | null;
  quote_token_price_base_token: string | null;
  address: string;
  name: string;
  pool_created_at: string | null;
  token_price_usd: string | null;
  fdv_usd: string | null;
  market_cap_usd: string | null;
  price_change_percentage: {
    m5: string | null;
    h1: string | null;
    h6: string | null;
    h24: string | null;
  };
  transactions: {
    m5: { buys: number; sells: number; buyers: number; sellers: number };
    m15: { buys: number; sells: number; buyers: number; sellers: number };
    m30: { buys: number; sells: number; buyers: number; sellers: number };
    h1: { buys: number; sells: number; buyers: number; sellers: number };
    h24: { buys: number; sells: number; buyers: number; sellers: number };
  };
  volume_usd: {
    m5: string | null;
    h1: string | null;
    h6: string | null;
    h24: string | null;
  };
  reserve_in_usd: string | null;
}

export interface PoolRelationships {
  base_token: { data: { id: string; type: string } };
  quote_token: { data: { id: string; type: string } };
  dex: { data: { id: string; type: string } };
}

export interface CoinGeckoPool {
  id: string;
  type: "pool";
  attributes: PoolAttributes;
  relationships: PoolRelationships;
}

export interface PoolListResponse {
  data: CoinGeckoPool[];
  meta?: { page?: number };
}

export interface OhlcvPoint {
  /** Unix timestamp (seconds). */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface TokenPrice {
  address: string;
  usd: number | null;
  usd24hChange: number | null;
  fetchedAt: string;
}
