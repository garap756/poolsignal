// Activity Consistency Score (ACS), 0-100.
//   ACS = 100 * (1 - min(1, CV / CVcap))
//   CV = stddev(hourlyVolumes) / mean(hourlyVolumes), CVcap default 2.
// Steady hourly volume scores high; bursty, single-spike volume scores low.
// Null when fewer than 2 hourly observations exist.

import { coefficientOfVariation, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface AcsInputs {
  hourlyVolumesUsd: number[];
  cvCap: number;
}

export type ActivityConsistencyScore = Score<AcsInputs> & { cv: number | null };

export function computeACS(
  inputs: AcsInputs,
  inputRef: ScoreInputRef,
): ActivityConsistencyScore {
  const cv = coefficientOfVariation(inputs.hourlyVolumesUsd);
  if (cv === null) {
    return {
      value: null,
      cv: null,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: need at least 2 hourly volume observations",
    };
  }
  const value = 100 * (1 - Math.min(1, cv / inputs.cvCap));
  return {
    value: Math.round(value * 100) / 100,
    cv: Math.round(cv * 10000) / 10000,
    ...scoreMeta(inputRef),
    inputs,
  };
}

export const DEFAULT_CV_CAP = 2;
