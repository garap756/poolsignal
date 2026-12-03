// Hype Gap (HG), -100..100.
//   HG = Momentum - LiquidityConfirmation
//   Momentum             = clamp(priceChange24hPct, -100, 100)
//   LiquidityConfirmation = LHS - 50  (LHS 0-100 recentered to -50..50)
// Positive HG: price is running ahead of what liquidity supports (hype).
// Negative HG: liquidity is stronger than the price move (quiet strength).
// Null when price change or LHS is missing.

import { clamp, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface HypeGapInputs {
  priceChange24hPct: number | null;
  lhs: number | null;
}

export type HypeGap = Score<HypeGapInputs> & {
  momentum: number | null;
  liquidityConfirmation: number | null;
};

export function computeHypeGap(inputs: HypeGapInputs, inputRef: ScoreInputRef): HypeGap {
  const momentum =
    inputs.priceChange24hPct === null ? null : clamp(inputs.priceChange24hPct, -100, 100);
  const liquidityConfirmation =
    inputs.lhs === null ? null : clamp(inputs.lhs - 50, -50, 50);
  if (momentum === null || liquidityConfirmation === null) {
    return {
      value: null,
      momentum,
      liquidityConfirmation,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: price change 24h or LHS missing",
    };
  }
  const value = clamp(momentum - liquidityConfirmation, -100, 100);
  return {
    value: Math.round(value * 100) / 100,
    momentum,
    liquidityConfirmation,
    ...scoreMeta(inputRef),
    inputs,
  };
}
