// Data Confidence (DC), 0-100.
//   DC = 100 * (0.35*F + 0.25*C + 0.20*S + 0.20*T)
//   F = field completeness — fraction of required fields present (0-1)
//   C = coverage           — OHLCV points present / points requested (0-1)
//   S = source trust       — live CoinGecko = 1, mock = 0.3, stale cache = 0.6
//   T = freshness          — 1 at fetch time, decays linearly to 0 over 60 min
// Null only when F cannot be computed (no fields at all were requested).

import { clamp, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface DcInputs {
  fieldsPresent: number;
  fieldsTotal: number;
  ohlcvPointsPresent: number;
  ohlcvPointsRequested: number;
  /** "live" | "mock" | "cache" */
  sourceKind: "live" | "mock" | "cache";
  /** Age of the fetched data in seconds. */
  dataAgeSeconds: number;
}

export type DataConfidence = Score<DcInputs> & {
  components: { completeness: number; coverage: number; sourceTrust: number; freshness: number };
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
  const coverage =
    inputs.ohlcvPointsRequested > 0
      ? clamp(inputs.ohlcvPointsPresent / inputs.ohlcvPointsRequested, 0, 1)
      : 0;
  const sourceTrust = SOURCE_TRUST[inputs.sourceKind];
  const freshness = freshnessScore(inputs.dataAgeSeconds);
  if (inputs.fieldsTotal === 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      components: { completeness, coverage, sourceTrust, freshness },
      reason: "insufficient-data: no fields requested",
    };
  }
  const value =
    100 * (0.35 * completeness + 0.25 * coverage + 0.2 * sourceTrust + 0.2 * freshness);
  return {
    value: Math.round(value * 100) / 100,
    ...scoreMeta(inputRef),
    inputs,
    components: {
      completeness: Math.round(completeness * 100) / 100,
      coverage: Math.round(coverage * 100) / 100,
      sourceTrust,
      freshness: Math.round(freshness * 100) / 100,
    },
  };
}
