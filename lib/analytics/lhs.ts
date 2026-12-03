// Liquidity Health Score (LHS), 0-100.
//   LHS = 0.35*R + 0.25*C + 0.20*A + 0.20*D
//   R = reserve depth      — log10 scale of reserve USD, $1k -> 0, $1M -> 100
//   C = change stability   — inverse of |24h price change|, capped at 50%
//   A = pool age           — 0 days -> 0, 30 days -> 100 (linear)
//   D = depth stability    — inverse of |24h reserve change| when available,
//                            else null (component skipped, weights renormalized)
//
// Missing components are skipped and the remaining weights are renormalized.
// LHS is null only when NO component can be computed.

import { clamp, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface LhsInputs {
  reserveUsd: number | null;
  priceChange24hPct: number | null;
  poolAgeDays: number | null;
  reserveChange24hPct: number | null;
}

export type LiquidityHealthScore = Score<LhsInputs> & {
  components: {
    reserveDepth: number | null;
    changeStability: number | null;
    age: number | null;
    depthStability: number | null;
  };
};

export function reserveDepthScore(reserveUsd: number | null): number | null {
  if (reserveUsd === null || reserveUsd <= 0) return null;
  // log10($1,000)=3 -> 0 ; log10($1,000,000)=6 -> 100
  return clamp(((Math.log10(reserveUsd) - 3) / 3) * 100, 0, 100);
}

export function changeStabilityScore(priceChange24hPct: number | null): number | null {
  if (priceChange24hPct === null) return null;
  return clamp(100 - (Math.abs(priceChange24hPct) / 50) * 100, 0, 100);
}

export function ageScore(poolAgeDays: number | null): number | null {
  if (poolAgeDays === null || poolAgeDays < 0) return null;
  return clamp((poolAgeDays / 30) * 100, 0, 100);
}

export function depthStabilityScore(reserveChange24hPct: number | null): number | null {
  if (reserveChange24hPct === null) return null;
  return clamp(100 - (Math.abs(reserveChange24hPct) / 50) * 100, 0, 100);
}

export function computeLHS(inputs: LhsInputs, inputRef: ScoreInputRef): LiquidityHealthScore {
  const components = {
    reserveDepth: reserveDepthScore(inputs.reserveUsd),
    changeStability: changeStabilityScore(inputs.priceChange24hPct),
    age: ageScore(inputs.poolAgeDays),
    depthStability: depthStabilityScore(inputs.reserveChange24hPct),
  };
  const parts: Array<[number | null, number]> = [
    [components.reserveDepth, 0.35],
    [components.changeStability, 0.25],
    [components.age, 0.2],
    [components.depthStability, 0.2],
  ];
  const available = parts.filter(([v]) => v !== null) as Array<[number, number]>;
  if (available.length === 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      components,
      reason: "insufficient-data: no LHS component computable (reserve, price change, age all missing)",
    };
  }
  const weightSum = available.reduce((a, [, w]) => a + w, 0);
  const value =
    available.reduce((a, [v, w]) => a + v * w, 0) / weightSum;
  return { value: Math.round(value * 100) / 100, ...scoreMeta(inputRef), inputs, components };
}
