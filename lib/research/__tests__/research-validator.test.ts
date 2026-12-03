// PoolSignal — Phase 3 tests: evidence validator + research agents.
// The validator must REJECT fabricated numbers, changed scores,
// manipulation / safety / audit / prediction claims, and findings
// without period or source — and ACCEPT findings built from evidence.

import { describe, expect, it } from "vitest";
import { validateFinding, validateMemoText } from "../validator";
import type { EvidenceBundle, ResearchFinding } from "../types";

function makeBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    poolAddress: "279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY",
    poolName: "goob / SOL",
    dexId: "pump-fun",
    period: "2026-12-03T13:49:42.000Z → 2026-12-03T13:50:01.000Z",
    periodStart: "2026-12-03T13:49:42.000Z",
    periodEnd: "2026-12-03T13:50:01.000Z",
    facts: [
      { id: "reserve_usd", label: "Reserve", value: 1816.81, unit: "USD", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "volume_24h_usd", label: "Volume 24h", value: 6.45, unit: "USD", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "txns_24h", label: "Txns 24h", value: 1, unit: "txns", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "price_change_24h_pct", label: "Price change 24h", value: 12.3, unit: "%", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "lhs", label: "LHS", value: 55.56, unit: "0-100", source: "poolsignal:analytics", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "mqs", label: "MQS", value: 60.56, unit: "0-100", source: "poolsignal:analytics", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "hype_gap", label: "Hype Gap", value: 30.71, unit: "-100..100", source: "poolsignal:analytics", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "dc", label: "DC", value: 80, unit: "0-100", source: "poolsignal:analytics", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "snapshot_count", label: "Snapshots", value: 2, unit: "snapshots", source: "poolsignal:survival", fetchedAt: "2026-12-03T13:50:01.000Z" },
      { id: "survival_threshold_usd", label: "Threshold", value: 1000, unit: "USD", source: "poolsignal:survival", fetchedAt: "2026-12-03T13:50:01.000Z" },
    ],
    scores: {
      lhs: 55.56, vqs: null, acs: null, hypeGap: 30.71, mqs: 60.56, dc: 80,
      formulaVersion: "1.0.0", calculatedAt: "2026-12-03T13:50:01.000Z",
    },
    survival: {
      status: "survived", statusReason: "reserve ok", cohortKind: "prospective",
      ageDays: 0.1, ageBucket: "0-1d", bucketSurvivalRate: 68.42,
      dexSurvivalRate: 70, medianReserveUsdBucket: 1816.81,
    },
    snapshotsTotal: 2,
    observationStartedAt: "2026-12-03T13:49:42.000Z",
    dataKind: "live",
    ...overrides,
  };
}

function makeFinding(overrides: Partial<ResearchFinding> = {}): ResearchFinding {
  return {
    id: "test-1",
    agent: "market",
    title: "Price rose 12.3% in the last 24h",
    summary: "The base token price rose 12.3% over the last 24 hours.",
    severity: "info",
    evidenceRefs: ["price_change_24h_pct"],
    numericClaims: [{ label: "price_change_24h_pct", value: 12.3, evidenceId: "price_change_24h_pct" }],
    scoreClaims: [],
    period: "2026-12-03T13:49:42.000Z → 2026-12-03T13:50:01.000Z",
    source: "/onchain/pools",
    ...overrides,
  };
}

describe("validator accepts evidence-grounded findings", () => {
  it("passes a finding built from evidence", () => {
    const bundle = makeBundle();
    expect(validateFinding(makeFinding(), bundle)).toEqual([]);
  });

  it("passes a score claim that matches the engine", () => {
    const bundle = makeBundle();
    const f = makeFinding({
      title: "Liquidity Health Score 55.56 of 100",
      summary: "The Analytics Engine rates liquidity health at 55.56 of 100.",
      scoreClaims: [{ score: "LHS", value: 55.56 }],
      evidenceRefs: ["lhs"],
      numericClaims: [{ label: "lhs", value: 55.56, evidenceId: "lhs" }],
    });
    expect(validateFinding(f, bundle)).toEqual([]);
  });

  it("passes memo text with only evidence numbers + timestamps", () => {
    const bundle = makeBundle();
    const memo = [
      "# Memo — goob / SOL",
      "Pool: 279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY (pump-fun)",
      "Observation window: 2026-12-03T13:49:42.000Z → 2026-12-03T13:50:01.000Z",
      "Reserve: $1,816.81. Volume (24h): $6.45. Price change (24h): 12.3%.",
      "Liquidity Health Score: 55.56 of 100. Market Quality Score: 60.56 of 100.",
    ].join("\n");
    expect(validateMemoText(memo, bundle)).toEqual([]);
  });

  it("passes a fall described with the absolute value of a negative fact", () => {
    const bundle = makeBundle({
      facts: [
        { id: "price_change_24h_pct", label: "Price change 24h", value: -11.78, unit: "%", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      ],
    });
    const f = makeFinding({
      title: "Price fell 11.8% in the last 24h",
      summary: "The base token price fell 11.8% over the last 24 hours.",
      evidenceRefs: ["price_change_24h_pct"],
      numericClaims: [{ label: "price_change_24h_pct", value: -11.78, evidenceId: "price_change_24h_pct" }],
    });
    expect(validateFinding(f, bundle)).toEqual([]);
  });

  it("passes memo text naming the formula version (v1.1.0 is not a measurement)", () => {
    const bundle = makeBundle();
    const memo = [
      "# Memo — goob / SOL",
      "Data: CoinGecko (live). Scores: Analytics Engine formula v1.1.0.",
      "Reserve: $1,816.81. Price change (24h): 12.3%.",
    ].join("\n");
    expect(validateMemoText(memo, bundle)).toEqual([]);
  });
});

describe("validator rejects fabricated numbers (G1)", () => {
  it("rejects a numeric claim that differs from evidence", () => {
    const bundle = makeBundle();
    const f = makeFinding({
      numericClaims: [{ label: "price_change_24h_pct", value: 99.9, evidenceId: "price_change_24h_pct" }],
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G1-number-not-in-evidence")).toBe(true);
  });

  it("rejects a free-text number with no evidence", () => {
    const bundle = makeBundle();
    const f = makeFinding({
      summary: "The pool will surely reach $50,000 reserve tomorrow.",
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G1-number-not-in-evidence")).toBe(true);
  });

  it("rejects a numeric claim citing null evidence", () => {
    const bundle = makeBundle({
      facts: [
        { id: "vqs", label: "VQS", value: null, unit: "0-100", source: "poolsignal:analytics", fetchedAt: "2026-12-03T13:50:01.000Z" },
      ],
    });
    const f = makeFinding({
      numericClaims: [{ label: "vqs", value: 70, evidenceId: "vqs" }],
      evidenceRefs: ["vqs"],
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G1-number-not-in-evidence")).toBe(true);
  });

  it("still rejects a fall magnitude that matches no evidence (absolute match is not a free pass)", () => {
    const bundle = makeBundle({
      facts: [
        { id: "price_change_24h_pct", label: "Price change 24h", value: -11.78, unit: "%", source: "/onchain/pools", fetchedAt: "2026-12-03T13:50:01.000Z" },
      ],
    });
    const f = makeFinding({
      title: "Price fell 42% in the last 24h",
      summary: "The base token price fell 42% over the last 24 hours.",
      evidenceRefs: ["price_change_24h_pct"],
      numericClaims: [{ label: "price_change_24h_pct", value: -11.78, evidenceId: "price_change_24h_pct" }],
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G1-number-not-in-evidence")).toBe(true);
  });
});

describe("validator rejects changed scores (G2)", () => {
  it("rejects a restated LHS that differs from the engine", () => {
    const bundle = makeBundle();
    const f = makeFinding({
      title: "Liquidity Health Score 99.0 of 100",
      summary: "The Analytics Engine rates liquidity health at 99.0 of 100.",
      scoreClaims: [{ score: "LHS", value: 99 }],
      evidenceRefs: ["lhs"],
      numericClaims: [{ label: "lhs", value: 99, evidenceId: "lhs" }],
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G2-score-changed")).toBe(true);
  });

  it("rejects a score claim for a score the engine did not compute", () => {
    const bundle = makeBundle();
    const f = makeFinding({
      title: "Volume Quality Score 70.0 of 100",
      summary: "Volume quality is 70.0 of 100.",
      scoreClaims: [{ score: "VQS", value: 70 }],
      evidenceRefs: ["lhs"],
      numericClaims: [],
    });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G2-score-not-computable")).toBe(true);
  });
});

describe("validator rejects banned claims (G3/G4/G5)", () => {
  it("rejects a manipulation conclusion", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "The volume spike proves this token is manipulated." });
    const v = validateFinding(f, bundle);
    expect(v.some((x) => x.rule === "G3-no-manipulation-claim")).toBe(true);
  });

  it("rejects a wash-trading conclusion", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "This looks like wash trading." });
    expect(validateFinding(f, bundle).some((x) => x.rule === "G3-no-manipulation-claim")).toBe(true);
  });

  it("rejects a safety claim from a score", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "With a high score this token aman to hold." });
    expect(validateFinding(f, bundle).some((x) => x.rule === "G4-no-audit-claim")).toBe(true);
  });

  it("rejects an audit claim", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "The token passed a security audit." });
    expect(validateFinding(f, bundle).some((x) => x.rule === "G4-no-audit-claim")).toBe(true);
  });

  it("rejects a price prediction stated as fact", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "The price akan naik sharply next week." });
    expect(validateFinding(f, bundle).some((x) => x.rule === "G5-no-price-prediction")).toBe(true);
  });

  it("rejects a price target", () => {
    const bundle = makeBundle();
    const f = makeFinding({ summary: "Our price target is $2.00." });
    expect(validateFinding(f, bundle).some((x) => x.rule === "G5-no-price-prediction")).toBe(true);
  });
});

describe("validator enforces period, source, and evidence refs (G6)", () => {
  it("rejects a finding without a period", () => {
    const bundle = makeBundle();
    expect(
      validateFinding(makeFinding({ period: "" }), bundle).some((x) => x.rule === "G6-missing-period"),
    ).toBe(true);
  });

  it("rejects a finding without a source", () => {
    const bundle = makeBundle();
    expect(
      validateFinding(makeFinding({ source: "" }), bundle).some((x) => x.rule === "G6-missing-source"),
    ).toBe(true);
  });

  it("rejects a finding citing unknown evidence", () => {
    const bundle = makeBundle();
    const f = makeFinding({ evidenceRefs: ["holder_concentration"] });
    expect(
      validateFinding(f, bundle).some((x) => x.rule === "G6-unknown-evidence-ref"),
    ).toBe(true);
  });
});
