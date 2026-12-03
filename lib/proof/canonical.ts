// PoolSignal — Proof of Research: canonicalization + SHA-256 (Phase 3).
//
// The memo on Solana stores ONLY a hash of the report, never the report
// itself and never any secret. The hash is computed over a canonical
// (key-sorted, deterministic) JSON representation of the report content,
// so the same report always hashes the same way and any change — even
// one character — changes the hash.

import { createHash } from "node:crypto";
import type { ReportContent } from "../research/types";

/** Recursively sort object keys so JSON.stringify is deterministic. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map(
    (k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`,
  );
  return `{${parts.join(",")}}`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The exact content that gets hashed: report identity + findings +
 * memo + validation outcome. Status / timestamps of publication are
 * NOT part of the hash — publishing does not change what was verified.
 */
export function canonicalReportContent(report: ReportContent): string {
  const content = {
    formulaVersion: report.formulaVersion,
    focus: report.focus,
    id: report.id,
    memoMarkdown: report.memoMarkdown,
    memoMode: report.memoMode,
    poolAddress: report.poolAddress,
    poolName: report.poolName,
    createdAt: report.createdAt,
    findings: report.findings.map((f) => ({
      agent: f.agent,
      evidenceRefs: [...f.evidenceRefs].sort(),
      id: f.id,
      numericClaims: f.numericClaims,
      period: f.period,
      scoreClaims: f.scoreClaims,
      severity: f.severity,
      source: f.source,
      summary: f.summary,
      title: f.title,
    })),
    validationPassed: report.validationPassed,
  };
  return canonicalJson(content);
}

export function hashReport(report: ReportContent): string {
  return sha256Hex(canonicalReportContent(report));
}

export interface MemoPayload {
  protocol: "PoolSignal";
  version: 1;
  report_id: string;
  hash_algorithm: "SHA-256";
  report_hash: string;
}

/** Memo payload byte limit: keep well under the Memo program's practical size. */
export const MEMO_MAX_BYTES = 400;

/**
 * Build the memo payload for a report hash. Throws when the payload
 * would exceed the size limit. The payload carries NO email, password,
 * API key, private key, personal info, or report body — only identifiers
 * and the hash.
 */
export function buildMemoPayload(reportId: string, reportHash: string): MemoPayload {
  const payload: MemoPayload = {
    protocol: "PoolSignal",
    version: 1,
    report_id: reportId,
    hash_algorithm: "SHA-256",
    report_hash: reportHash,
  };
  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (bytes > MEMO_MAX_BYTES) {
    throw new Error(`Memo payload too large: ${bytes} bytes (max ${MEMO_MAX_BYTES}).`);
  }
  return payload;
}

/** Fields that must NEVER appear in a memo payload (checked in tests). */
export const MEMO_FORBIDDEN_KEYS = [
  "email",
  "password",
  "api_key",
  "apikey",
  "private_key",
  "seed",
  "secret",
  "memo_markdown",
  "report_body",
];
