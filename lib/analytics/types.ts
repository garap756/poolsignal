// PoolSignal analytics engine — shared types.
// Rule: a score is `null` when its inputs are missing. Never substitute 0.
// Every score carries formula_version, calculated_at, and the input
// snapshot it was computed from, so any number can be traced back.

export const FORMULA_VERSION = "1.0.0";

export interface ScoreInputRef {
  /** Source endpoint path or "mock" / "insufficient-data". */
  source: string;
  fetchedAt: string;
  /** Pool address or cohort id the inputs describe. */
  subject: string;
}

export interface Score<TInputs> {
  /** 0-100 (or -100..100 for Hype Gap). Null when inputs are missing. */
  value: number | null;
  formula_version: string;
  calculated_at: string;
  inputs: TInputs;
  input_ref: ScoreInputRef;
  /** Why the value is null, when it is. */
  reason?: string;
}

export function scoreMeta(inputRef: ScoreInputRef) {
  return {
    formula_version: FORMULA_VERSION,
    calculated_at: new Date().toISOString(),
    input_ref: inputRef,
  };
}

/** Clamp a number into [min, max]. */
export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Mean of a number array; null when empty. */
export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Population standard deviation; null when fewer than 2 values. */
export function stddev(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values);
  if (m === null) return null;
  const variance =
    values.reduce((a, b) => a + (b - m) * (b - m), 0) / values.length;
  return Math.sqrt(variance);
}

/** Coefficient of variation (std / mean); null when undefined. */
export function coefficientOfVariation(values: number[]): number | null {
  const m = mean(values);
  const s = stddev(values);
  if (m === null || s === null || m === 0) return null;
  return Math.abs(s / m);
}

/**
 * Percentile rank of `value` within `peers` (0-100).
 * Returns null when the peer set is empty.
 */
export function peerPercentile(value: number, peers: number[]): number | null {
  if (peers.length === 0) return null;
  const below = peers.filter((p) => p < value).length;
  const equal = peers.filter((p) => p === value).length;
  return ((below + 0.5 * equal) / peers.length) * 100;
}
