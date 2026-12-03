// PoolSignal analytics engine — public entry point.
// Scores one pool end to end from a normalized CoinGecko pool + optional
// OHLCV hourly volumes + peer turnovers. Deterministic: same inputs,
// same outputs. All callers must go through lib/analytics/score-service.ts
// (scorePoolCanonical / scoreManyCanonical), which supplies ONE canonical
// peer group and ONE run clock per scoring run — scoring the same pool
// through different pages with different peer sets was the Phase 5a bug
// (see docs/score-consistency-audit.md).

import type { NormalizedPool } from "../coingecko/adapter";
import { computeACS, DEFAULT_CV_CAP } from "./acs";
import { computeDC } from "./data-confidence";
import { computeHypeGap } from "./hype-gap";
import { computeLHS } from "./lhs";
import { computeMQS } from "./mqs";
import { computeVQS } from "./vqs";
import {
  FORMULA_VERSION,
  sha16Hex,
  type ScoreInputRef,
  type ScoreKind,
} from "./types";
import type { CanonicalPeerGroup } from "./score-service";

export { FORMULA_VERSION };
export * from "./types";
export * from "./lhs";
export * from "./vqs";
export * from "./acs";
export * from "./hype-gap";
export * from "./mqs";
export * from "./data-confidence";
export * from "./survival";

/** How each score is measured — VQS is a percentile, the rest absolute (Hype Gap a difference). */
export const SCORE_KINDS: Record<"lhs" | "vqs" | "acs" | "hypeGap" | "dc" | "mqs", ScoreKind> = {
  lhs: "absolute",
  vqs: "percentile",
  acs: "absolute",
  hypeGap: "difference",
  dc: "absolute",
  mqs: "absolute",
};

export interface PoolScoreSet {
  address: string;
  formula_version: string;
  calculated_at: string;
  /**
   * Content id of the full scoring input set. It includes metric values,
   * source, age/freshness inputs, OHLCV values, reserve change, formula,
   * and canonical peer-group id.
   */
  score_snapshot_id: string;
  /**
   * Canonical peer group this score was computed against (null for ad-hoc
   * calls without a group — those are not comparable across pages).
   */
  peer_group_id: string | null;
  peer_group_size: number;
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
  /**
   * Peer turnovers for the VQS percentile. Ignored when `peerGroup` is
   * given — the canonical group is the only peer set the service uses.
   */
  peerTurnovers?: number[];
  /** Canonical peer group (from the score service). */
  peerGroup?: CanonicalPeerGroup;
  /** OHLCV coverage actually present vs requested. Recorded for traceability; v1.1.0 DC no longer uses coverage. */
  ohlcvPointsPresent?: number;
  ohlcvPointsRequested?: number;
  sourceKind?: "live" | "mock" | "cache";
  /**
   * 24h reserve change (%) from snapshot history. Phase 2 collector fills
   * this from the previous snapshot; null when no history exists.
   */
  reserveChange24hPct?: number | null;
  /**
   * Run clock: one scoring run shares a single timestamp, so every score
   * in the run stamps the same calculated_at. Defaults to now.
   */
  now?: Date;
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
  const now = options.now ?? new Date();
  const calculatedAt = now.toISOString();
  const ref: ScoreInputRef = {
    source: pool.source,
    fetchedAt: pool.fetchedAt,
    subject: pool.address,
    calculatedAt,
  };
  // Pool age is rounded to 3 decimals (days): a scoring run minutes apart
  // must not move LHS by clock drift alone.
  const rawAgeDays = poolAgeDays(pool.poolCreatedAt, now);
  const ageDays = rawAgeDays === null ? null : Math.round(rawAgeDays * 1000) / 1000;
  // Data age is quantized to whole minutes for the same reason.
  const dataAgeSeconds = Math.max(
    0,
    Math.floor((now.getTime() - new Date(pool.fetchedAt).getTime()) / 60_000) * 60,
  );
  const peerGroup = options.peerGroup ?? null;
  const peerTurnovers = peerGroup ? peerGroup.turnovers : (options.peerTurnovers ?? []);

  const lhs = { ...computeLHS(
    {
      reserveUsd: pool.reserveUsd,
      priceChange24hPct: pool.priceChange24hPct,
      poolAgeDays: ageDays,
      reserveChange24hPct: options.reserveChange24hPct ?? null,
    },
    ref,
  ), kind: SCORE_KINDS.lhs };
  const vqs = { ...computeVQS(
    {
      volume24hUsd: pool.volume24hUsd,
      reserveUsd: pool.reserveUsd,
      peerTurnovers,
    },
    ref,
  ), kind: SCORE_KINDS.vqs };
  // ACS stays a standalone diagnostic: hourly volumes exist only on detail.
  // v1.1.0 MQS no longer includes ACS (see mqs.ts).
  const acs = { ...computeACS(
    {
      hourlyVolumesUsd: options.hourlyVolumesUsd ?? [],
      cvCap: DEFAULT_CV_CAP,
    },
    ref,
  ), kind: SCORE_KINDS.acs };
  const hypeGap = { ...computeHypeGap(
    { priceChange24hPct: pool.priceChange24hPct, lhs: lhs.value },
    ref,
  ), kind: SCORE_KINDS.hypeGap };
  const sourceKind = options.sourceKind ?? (pool.source === "mock" ? "mock" : "live");
  const dc = { ...computeDC(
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
      sourceKind,
      dataAgeSeconds,
    },
    ref,
  ), kind: SCORE_KINDS.dc };
  const mqs = { ...computeMQS(
    {
      lhs: lhs.value,
      vqs: vqs.value,
      priceChange24hPct: pool.priceChange24hPct,
      dc: dc.value,
    },
    ref,
  ), kind: SCORE_KINDS.mqs };

  return {
    address: pool.address,
    formula_version: FORMULA_VERSION,
    calculated_at: calculatedAt,
    score_snapshot_id: `ss_${sha16Hex({
      address: pool.address,
      fetchedAt: pool.fetchedAt,
      source: pool.source,
      formula_version: FORMULA_VERSION,
      peer_group_id: peerGroup ? peerGroup.id : null,
      poolInputs: {
        priceUsd: pool.priceUsd,
        reserveUsd: pool.reserveUsd,
        volume24hUsd: pool.volume24hUsd,
        fdvUsd: pool.fdvUsd,
        marketCapUsd: pool.marketCapUsd,
        priceChange24hPct: pool.priceChange24hPct,
        poolCreatedAt: pool.poolCreatedAt,
        txns24hBuys: pool.txns24hBuys,
        txns24hSells: pool.txns24hSells,
      },
      sourceKind,
      ageDays,
      dataAgeSeconds,
      hourlyVolumesUsd: options.hourlyVolumesUsd ?? [],
      ohlcvPointsPresent: options.ohlcvPointsPresent ?? 0,
      ohlcvPointsRequested: options.ohlcvPointsRequested ?? 0,
      reserveChange24hPct: options.reserveChange24hPct ?? null,
    })}`,
    peer_group_id: peerGroup ? peerGroup.id : null,
    peer_group_size: peerGroup ? peerGroup.size : 0,
    lhs,
    vqs,
    acs,
    hypeGap,
    dc,
    mqs,
  };
}
