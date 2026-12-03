// Market Quality Score (MQS), 0-100 — the composite PoolSignal score.
//   MQS = 0.30*LHS + 0.25*VQS + 0.15*MS + 0.10*DC
//   MS = momentum score, 0-100: 50 is neutral, clamp(50 + priceChange24hPct).
// Missing components are skipped and remaining weights renormalized.
// MQS is null when no component is available.
//
// v1.1.0 (Phase 5a): ACS was removed from the composite. ACS needs hourly
// OHLCV, which the list context cannot fetch per pool — including it only
// on detail made MQS path-dependent (same pool, different MQS on Discover
// vs detail; see docs/score-consistency-audit.md). ACS remains a standalone
// diagnostic on pool detail; it no longer moves MQS.

import { clamp, scoreMeta, type Score, type ScoreInputRef } from "./types";

export interface MqsInputs {
  lhs: number | null;
  vqs: number | null;
  /** 24h price change in percent; converted to MS inside. */
  priceChange24hPct: number | null;
  dc: number | null;
}

export type MarketQualityScore = Score<MqsInputs> & {
  components: {
    lhs: number | null;
    vqs: number | null;
    momentumScore: number | null;
    dc: number | null;
  };
};

export function momentumScore(priceChange24hPct: number | null): number | null {
  if (priceChange24hPct === null) return null;
  return clamp(50 + priceChange24hPct, 0, 100);
}

export function computeMQS(inputs: MqsInputs, inputRef: ScoreInputRef): MarketQualityScore {
  const ms = momentumScore(inputs.priceChange24hPct);
  const components = {
    lhs: inputs.lhs,
    vqs: inputs.vqs,
    momentumScore: ms,
    dc: inputs.dc,
  };
  const parts: Array<[number | null, number]> = [
    [components.lhs, 0.3],
    [components.vqs, 0.25],
    [components.momentumScore, 0.15],
    [components.dc, 0.1],
  ];
  const available = parts.filter(([v]) => v !== null) as Array<[number, number]>;
  if (available.length === 0) {
    return {
      value: null,
      ...scoreMeta(inputRef),
      inputs,
      components,
      reason: "insufficient-data: no MQS component available",
    };
  }
  const weightSum = available.reduce((a, [, w]) => a + w, 0);
  const value = available.reduce((a, [v, w]) => a + v * w, 0) / weightSum;
  return { value: Math.round(value * 100) / 100, ...scoreMeta(inputRef), inputs, components };
}
