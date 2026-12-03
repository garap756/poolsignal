// PoolSignal analytics engine — shared types.
// Rule: a score is `null` when its inputs are missing. Never substitute 0.
// Every score carries formula_version, calculated_at, and the input
// snapshot it was computed from, so any number can be traced back.
//
// Formula v1.1.0 (3 Dec 2026, Phase 5a — score consistency):
//   - VQS peer group is the canonical discovery cohort (see
//     lib/analytics/score-service.ts), not the caller's page-local set.
//   - MQS no longer includes ACS (ACS needs hourly OHLCV, unavailable in
//     list context); ACS stays a standalone detail diagnostic.
//   - DC no longer includes OHLCV coverage (same reason); DC is
//     completeness + source trust + freshness, renormalized.
//   See docs/score-consistency-audit.md for the before/after numbers.

export const FORMULA_VERSION = "1.1.0";

import { createHash } from "node:crypto";

/**
 * First 16 hex chars of SHA-256 over a canonical (key-sorted) JSON value.
 * Used for peer_group_id and score_snapshot_id — deterministic ids that
 * change exactly when the inputs they describe change.
 */
export function sha16Hex(value: unknown): string {
  const canonical = JSON.stringify(sortKeys(value));
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

/**
 * How a score is measured. VQS is a percentile against a peer group;
 * LHS / ACS / DC / MQS are absolute 0-100; Hype Gap is a difference
 * (-100..100). The kind is carried on every score so the UI and API can
 * label a percentile as a percentile instead of an absolute quality.
 */
export type ScoreKind = "absolute" | "percentile" | "difference";

export interface ScoreInputRef {
  /** Source endpoint path or "mock" / "insufficient-data". */
  source: string;
  fetchedAt: string;
  /** Pool address or cohort id the inputs describe. */
  subject: string;
  /**
   * Run clock shared by one scoring run (ISO timestamp). When set, every
   * score in the run stamps this as calculated_at instead of wall-clock
   * time, so one pool scored twice in a run is byte-identical. Absent for
   * direct (ad-hoc) compute* calls, which keep wall-clock time.
   */
  calculatedAt?: string;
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
  /** How the value is measured — see ScoreKind. Set by the score service. */
  kind?: ScoreKind;
}

export function scoreMeta(inputRef: ScoreInputRef, calculatedAt?: string) {
  return {
    formula_version: FORMULA_VERSION,
    // One scoring run shares a single timestamp (passed by the score
    // service via inputRef.calculatedAt); direct callers get wall-clock
    // time as before.
    calculated_at: inputRef.calculatedAt ?? calculatedAt ?? new Date().toISOString(),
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
