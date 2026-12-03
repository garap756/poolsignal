// Volume Quality Score (VQS), 0-100.
//   Turnover = Volume24hUSD / ReserveUSD
//   VQS = 100 * PeerPercentile(Turnover)
// A pool earns a high VQS only when its turnover is high RELATIVE TO ITS
// PEERS — raw volume alone is not quality. Null when turnover or the peer
// set is missing.

import { peerPercentile, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface VqsInputs {
  volume24hUsd: number | null;
  reserveUsd: number | null;
  /** Peer turnovers (same cohort, e.g. all new Solana pools today). */
  peerTurnovers: number[];
}

export function computeTurnover(volume24hUsd: number | null, reserveUsd: number | null): number | null {
  if (volume24hUsd === null || reserveUsd === null || reserveUsd <= 0) return null;
  return volume24hUsd / reserveUsd;
}

export type VolumeQualityScore = Score<VqsInputs> & { turnover: number | null };

export function computeVQS(inputs: VqsInputs, inputRef: ScoreInputRef): VolumeQualityScore {
  const turnover = computeTurnover(inputs.volume24hUsd, inputs.reserveUsd);
  if (turnover === null) {
    return {
      value: null,
      turnover: null,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: volume24h or reserve missing",
    };
  }
  const percentile = peerPercentile(turnover, inputs.peerTurnovers);
  if (percentile === null) {
    return {
      value: null,
      turnover,
      ...scoreMeta(inputRef),
      inputs,
      reason: "insufficient-data: empty peer set for percentile",
    };
  }
  return {
    value: Math.round(percentile * 100) / 100,
    turnover: Math.round(turnover * 10000) / 10000,
    ...scoreMeta(inputRef),
    inputs,
  };
}
