// PoolSignal — Phase 3 tests: proof canonicalization + memo payload.
// The hash must be stable for identical content and change when the
// content changes; the memo payload must stay small and carry no
// sensitive fields.

import { describe, expect, it } from "vitest";
import {
  buildMemoPayload,
  canonicalJson,
  hashReport,
  MEMO_FORBIDDEN_KEYS,
  MEMO_MAX_BYTES,
} from "../canonical";
import { base58Decode, MEMO_PROGRAM_ID } from "../solana";
import type { ReportContent } from "../../research/types";

function makeReport(overrides: Partial<ReportContent> = {}): ReportContent {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    poolAddress: "279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY",
    poolName: "goob / SOL",
    createdAt: "2026-12-03T13:50:01.000Z",
    focus: "overview",
    findings: [
      {
        id: "market-price-24h",
        agent: "market",
        title: "Price rose 12.3% in the last 24h",
        summary: "The base token price rose 12.3% over the last 24 hours.",
        severity: "info",
        evidenceRefs: ["price_change_24h_pct"],
        numericClaims: [{ label: "price_change_24h_pct", value: 12.3, evidenceId: "price_change_24h_pct" }],
        scoreClaims: [],
        period: "2026-12-03T13:49:42.000Z → 2026-12-03T13:50:01.000Z",
        source: "/onchain/pools",
      },
    ],
    memoMarkdown: "# Memo\n\nPrice rose 12.3% in the last 24h.",
    memoMode: "template",
    validationPassed: true,
    formulaVersion: "1.0.0",
    ...overrides,
  };
}

describe("memo program id", () => {
  it("is the real Solana Memo program (regression: a typo here 404s on send)", () => {
    expect(MEMO_PROGRAM_ID.toBase58()).toBe(
      "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
    );
  });
});

describe("canonical JSON", () => {
  it("sorts keys so object order does not matter", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("is stable across repeated calls", () => {
    const report = makeReport();
    expect(hashReport(report)).toBe(hashReport(report));
  });

  it("changes when the memo changes", () => {
    const a = hashReport(makeReport());
    const b = hashReport(makeReport({ memoMarkdown: "# Memo\n\nPrice rose 12.4% in the last 24h." }));
    expect(a).not.toBe(b);
  });

  it("changes when a finding changes", () => {
    const a = hashReport(makeReport());
    const changed = makeReport();
    changed.findings = [{ ...changed.findings[0], severity: "high" }];
    expect(hashReport(changed)).not.toBe(a);
  });

  it("produces a 64-char lowercase hex SHA-256", () => {
    expect(hashReport(makeReport())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("memo payload", () => {
  it("stays well under the size limit", () => {
    const payload = buildMemoPayload("11111111-2222-3333-4444-555555555555", "a".repeat(64));
    const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
    expect(bytes).toBeLessThanOrEqual(MEMO_MAX_BYTES);
    expect(payload.protocol).toBe("PoolSignal");
    expect(payload.version).toBe(1);
    expect(payload.hash_algorithm).toBe("SHA-256");
  });

  it("carries no sensitive field names", () => {
    const payload = buildMemoPayload("11111111-2222-3333-4444-555555555555", "b".repeat(64));
    const keys = Object.keys(payload);
    for (const forbidden of MEMO_FORBIDDEN_KEYS) {
      expect(keys).not.toContain(forbidden);
    }
    const json = JSON.stringify(payload);
    expect(json).not.toMatch(/password|private_key|api_key|seed/i);
  });
});

describe("base58 decode (memo instruction data)", () => {
  it('decodes the well-known "hello" vector', () => {
    const decoded = Buffer.from(base58Decode("Cn8eVZg")).toString("utf8");
    expect(decoded).toBe("hello");
  });

  it("round-trips a memo JSON payload", () => {
    const json = JSON.stringify({ protocol: "PoolSignal", version: 1 });
    // Base58 of the JSON above, computed independently (same alphabet).
    const encoded = "58MjQNYJ3svdXiZ7u1cBXey8cn8P9xzxd7bJufHQAYg7sHHuxEp";
    expect(Buffer.from(base58Decode(encoded)).toString("utf8")).toBe(json);
  });
});
