// Data Confidence (DC), 0-100.
//   DC = 100 * (0.35*F + 0.20*S + 0.20*T) / 0.75
//   F = field completeness — fraction of required fields present (0-1)
//   S = source trust       — live CoinGecko = 1, mock = 0.3, stale cache = 0.6
//   T = freshness          — 1 at fetch time, decays linearly to 0 over 60 min
// Null only when F cannot be computed (no fields at all were requested).
//
// v1.1.0 (Phase 5a): the OHLCV-coverage component (0.25 weight) was
// removed. The list context never fetches per-pool OHLCV (coverage 0),
// while detail fetches 24 hourly candles — the same pool scored DC 75 on
// the list and 76.04 on detail (see docs/score-consistency-audit.md).
// OHLCV points are still recorded in `inputs` for traceability and shown
// on detail as a diagnostic, but they no longer move DC.

import { clamp, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface DcInputs {
  fieldsPresent: number;
  fieldsTotal: number;
  /**
   * OHLCV points present / requested. Recorded for traceability only —
   * v1.1.0 no longer uses coverage in the DC value (see header).
   */
  ohlcvPointsPresent: number;
  ohlcvPointsRequested: number;
  /** "live" | "mock" | "cache" */
  sourceKind: "live" | "mock" | "cache";
  /** Age of the fetched data in seconds. */
  dataAgeSeconds: number;
}

export type DataConfidence = Score<DcInputs> & {
  components: { completeness: number; sourceTrust: number; freshness: number };
};

const SOURCE_TRUST: Record<DcInputs["sourceKind"], number> = {
  live: 1,
  cache: 0.6,
  mock: 0.3,
};

export const FRESHNESS_HALF_LIFE_SECONDS = 3600; // 60 minutes

export function freshnessScore(dataAgeSeconds: number): number {
  return clamp(1 - Math.max(0, dataAgeSeconds) / FRESHNESS_HALF_LIFE_SECONDS, 0, 1);
}

export function computeDC(inputs: DcInputs, inputRef: ScoreInputRef): DataConfidence {
  const completeness =
    inputs.fieldsTotal > 0 ? clamp(inputs.fieldsPresent / inputs.fieldsTotal, 0, 1) : 0;
  const sourceTrust = SOURCE_TRUST[inputs.sourceKind];
  const freshness = freshnessScore(inputs.dataAgeSeconds);
  if (inputs.fieldsTotal === 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      components: { completeness, sourceTrust, freshness },
      reason: "insufficient-data: no fields requested",
    };
  }
  // Weights sum to 0.75 (coverage removed in v1.1.0); renormalize.
  const value = (100 * (0.35 * completeness + 0.2 * sourceTrust + 0.2 * freshness)) / 0.75;
  return {
    value: Math.round(value * 100) / 100,
    ...scoreMeta(inputRef),
    inputs,
    components: {
      completeness: Math.round(completeness * 100) / 100,
      sourceTrust,
      freshness: Math.round(freshness * 100) / 100,
    },
  };
}
