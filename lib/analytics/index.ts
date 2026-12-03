// PoolSignal analytics engine — public entry point.
// Scores one pool end to end from a normalized CoinGecko pool + optional
// OHLCV hourly volumes + peer turnovers. Deterministic: same inputs,
// same outputs (except calculated_at timestamps).

import type { NormalizedPool } from "../coingecko/adapter";
import { computeACS, DEFAULT_CV_CAP } from "./acs";
import { computeDC } from "./data-confidence";
import { computeHypeGap } from "./hype-gap";
import { computeLHS } from "./lhs";
import { computeMQS } from "./mqs";
import { computeVQS } from "./vqs";
import { FORMULA_VERSION, type ScoreInputRef } from "./types";

export { FORMULA_VERSION };
export * from "./types";
export * from "./lhs";
export * from "./vqs";
export * from "./acs";
export * from "./hype-gap";
export * from "./mqs";
export * from "./data-confidence";
export * from "./survival";

export interface PoolScoreSet {
  address: string;
  formula_version: string;
  calculated_at: string;
  lhs: ReturnType<typeof computeLHS>;
  vqs: ReturnType<typeof computeVQS>;
  acs: ReturnType<typeof computeACS>;
  hypeGap: ReturnType<typeof computeHypeGap>;
  dc: ReturnType<typeof computeDC>;
  mqs: ReturnType<typeof computeMQS>;
}

export interface ScorePoolOptions {
  /** Hourly volume series (USD) for ACS; omit when unavailable. */
  hourlyVolumesUsd?: number[];
  /** Peer turnovers for the VQS percentile. */
  peerTurnovers?: number[];
  /** OHLCV coverage actually present vs requested. */
  ohlcvPointsPresent?: number;
  ohlcvPointsRequested?: number;
  sourceKind?: "live" | "mock" | "cache";
  /**
   * 24h reserve change (%) from snapshot history. Phase 2 collector fills
   * this from the previous snapshot; null when no history exists.
   */
  reserveChange24hPct?: number | null;
}

export function poolAgeDays(poolCreatedAt: string | null, now = new Date()): number | null {
  if (!poolCreatedAt) return null;
  const created = new Date(poolCreatedAt).getTime();
  if (Number.isNaN(created)) return null;
  return Math.max(0, (now.getTime() - created) / 86_400_000);
}

export function scorePool(
  pool: NormalizedPool,
  options: ScorePoolOptions = {},
): PoolScoreSet {
  const ref: ScoreInputRef = {
    source: pool.source,
    fetchedAt: pool.fetchedAt,
    subject: pool.address,
  };
  const ageDays = poolAgeDays(pool.poolCreatedAt);
  const dataAgeSeconds = Math.max(
    0,
    (Date.now() - new Date(pool.fetchedAt).getTime()) / 1000,
  );

  const lhs = computeLHS(
    {
      reserveUsd: pool.reserveUsd,
      priceChange24hPct: pool.priceChange24hPct,
      poolAgeDays: ageDays,
      reserveChange24hPct: options.reserveChange24hPct ?? null,
    },
    ref,
  );
  const vqs = computeVQS(
    {
      volume24hUsd: pool.volume24hUsd,
      reserveUsd: pool.reserveUsd,
      peerTurnovers: options.peerTurnovers ?? [],
    },
    ref,
  );
  const acs = computeACS(
    {
      hourlyVolumesUsd: options.hourlyVolumesUsd ?? [],
      cvCap: DEFAULT_CV_CAP,
    },
    ref,
  );
  const hypeGap = computeHypeGap(
    { priceChange24hPct: pool.priceChange24hPct, lhs: lhs.value },
    ref,
  );
  const dc = computeDC(
    {
      fieldsPresent: [
        pool.reserveUsd,
        pool.volume24hUsd,
        pool.priceChange24hPct,
        pool.poolCreatedAt,
        pool.priceUsd,
        pool.fdvUsd,
      ].filter((v) => v !== null).length,
      fieldsTotal: 6,
      ohlcvPointsPresent: options.ohlcvPointsPresent ?? 0,
      ohlcvPointsRequested: options.ohlcvPointsRequested ?? 0,
      sourceKind: options.sourceKind ?? (pool.source === "mock" ? "mock" : "live"),
      dataAgeSeconds,
    },
    ref,
  );
  const mqs = computeMQS(
    {
      lhs: lhs.value,
      vqs: vqs.value,
      acs: acs.value,
      priceChange24hPct: pool.priceChange24hPct,
      dc: dc.value,
    },
    ref,
  );

  return {
    address: pool.address,
    formula_version: FORMULA_VERSION,
    calculated_at: new Date().toISOString(),
    lhs,
    vqs,
    acs,
    hypeGap,
    dc,
    mqs,
  };
}
