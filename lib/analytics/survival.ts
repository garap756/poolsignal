// Liquidity Survival Rate, 0-100%.
//   SurvivalRate(t) = N_t / N_0 * 100
// N_0 = pools in the cohort at launch (or at cohort start), N_t = pools
// still "alive" at time t (reserve above the survival threshold).
// Null when N_0 is 0 or missing — a cohort with no pools has no survival rate.

import { scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface SurvivalInputs {
  cohortId: string;
  alivePools: number | null;
  totalPools: number | null;
  /** Reserve USD threshold for "alive". */
  survivalThresholdUsd: number;
  /** Age of the cohort at measurement, in days. */
  ageDays: number;
}

export type SurvivalRate = Score<SurvivalInputs>;

export function computeSurvivalRate(
  inputs: SurvivalInputs,
  inputRef: ScoreInputRef,
): SurvivalRate {
  if (inputs.totalPools === null || inputs.totalPools <= 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: cohort has no pools (N_0 = 0 or missing)",
    };
  }
  if (inputs.alivePools === null || inputs.alivePools < 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: alive pool count missing",
    };
  }
  const value = (inputs.alivePools / inputs.totalPools) * 100;
  return {
    value: Math.round(value * 100) / 100,
    ...scoreMeta(inputRef),
    inputs,
  };
}
