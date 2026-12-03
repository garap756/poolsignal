// Vitest unit tests for the PoolSignal analytics engine.
// Every formula is tested against hand-computed values so a regression
// in a weight or a cap fails loudly.

import { describe, expect, it } from "vitest";
import { computeACS, DEFAULT_CV_CAP } from "../acs";
import { computeDC } from "../data-confidence";
import { computeHypeGap } from "../hype-gap";
import { computeLHS } from "../lhs";
import { computeMQS, momentumScore } from "../mqs";
import { computeSurvivalRate } from "../survival";
import { computeTurnover, computeVQS } from "../vqs";
import { peerPercentile } from "../types";
import { poolAgeDays, scorePool } from "../index";
import type { NormalizedPool } from "../../coingecko/adapter";

const ref = { source: "test", fetchedAt: "2026-12-03T13:00:00.000Z", subject: "test" };

describe("LHS — Liquidity Health Score", () => {
  it("computes the weighted sum with all components present", () => {
    // R: reserve $100k -> log10=5 -> (5-3)/3*100 = 66.6667
    // C: |change| 10% -> 100 - 20 = 80
    // A: 15 days -> 50
    // D: null (skipped, weights renormalized: 0.35+0.25+0.20 = 0.80)
    const s = computeLHS(
      { reserveUsd: 100_000, priceChange24hPct: 10, poolAgeDays: 15, reserveChange24hPct: null },
      ref,
    );
    const expected = (66.6666667 * 0.35 + 80 * 0.25 + 50 * 0.2) / 0.8;
    expect(s.value).toBeCloseTo(expected, 1);
    expect(s.formula_version).toBe("1.1.0");
    expect(s.components.depthStability).toBeNull();
  });

  it("is null when no component is computable, never 0", () => {
    const s = computeLHS(
      { reserveUsd: null, priceChange24hPct: null, poolAgeDays: null, reserveChange24hPct: null },
      ref,
    );
    expect(s.value).toBeNull();
    expect(s.reason).toMatch(/insufficient-data/);
  });

  it("clamps reserve depth: $1k -> 0, $1M -> 100, $1B -> 100", () => {
    const at1k = computeLHS({ reserveUsd: 1_000, priceChange24hPct: 0, poolAgeDays: 30, reserveChange24hPct: 0 }, ref);
    expect(at1k.components.reserveDepth).toBe(0);
    const at1m = computeLHS({ reserveUsd: 1_000_000, priceChange24hPct: 0, poolAgeDays: 30, reserveChange24hPct: 0 }, ref);
    expect(at1m.components.reserveDepth).toBe(100);
    const at1b = computeLHS({ reserveUsd: 1_000_000_000, priceChange24hPct: 0, poolAgeDays: 30, reserveChange24hPct: 0 }, ref);
    expect(at1b.components.reserveDepth).toBe(100);
  });
});

describe("VQS — Volume Quality Score", () => {
  it("turnover = volume24h / reserve", () => {
    expect(computeTurnover(50_000, 100_000)).toBe(0.5);
    expect(computeTurnover(null, 100_000)).toBeNull();
    expect(computeTurnover(50_000, 0)).toBeNull();
  });

  it("VQS is the peer percentile of turnover", () => {
    const peers = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
    // 0.55 beats 5 of 10 peers (0.1-0.5) -> percentile 50
    expect(peerPercentile(0.55, peers)).toBeCloseTo(50, 5);
    const s = computeVQS({ volume24hUsd: 55_000, reserveUsd: 100_000, peerTurnovers: peers }, ref);
    expect(s.value).toBeCloseTo(50, 5);
    expect(s.turnover).toBeCloseTo(0.55, 4);
  });

  it("is null with an empty peer set", () => {
    const s = computeVQS({ volume24hUsd: 55_000, reserveUsd: 100_000, peerTurnovers: [] }, ref);
    expect(s.value).toBeNull();
  });
});

describe("ACS — Activity Consistency Score", () => {
  it("perfectly steady volume scores 100", () => {
    const s = computeACS({ hourlyVolumesUsd: [100, 100, 100, 100], cvCap: DEFAULT_CV_CAP }, ref);
    expect(s.value).toBe(100);
    expect(s.cv).toBe(0);
  });

  it("bursty volume scores low: CV=2 with cap 2 -> 0", () => {
    // mean 100, values [0,0,0,400]: std = 173.2, CV = 1.732 -> ACS = 100*(1-0.866) = 13.4
    const s = computeACS({ hourlyVolumesUsd: [0, 0, 0, 400], cvCap: 2 }, ref);
    expect(s.value).toBeCloseTo(13.4, 1);
  });

  it("is null with fewer than 2 observations", () => {
    const s = computeACS({ hourlyVolumesUsd: [100], cvCap: 2 }, ref);
    expect(s.value).toBeNull();
  });
});

describe("Hype Gap", () => {
  it("price running ahead of liquidity gives a positive gap", () => {
    // momentum +80, LHS 60 -> confirmation +10 -> HG = 70
    const s = computeHypeGap({ priceChange24hPct: 80, lhs: 60 }, ref);
    expect(s.value).toBe(70);
  });

  it("strong liquidity with flat price gives a negative gap", () => {
    const s = computeHypeGap({ priceChange24hPct: 0, lhs: 90 }, ref);
    expect(s.value).toBe(-40);
  });

  it("is null when LHS is missing", () => {
    expect(computeHypeGap({ priceChange24hPct: 50, lhs: null }, ref).value).toBeNull();
  });
});

describe("Data Confidence", () => {
  it("all fields + live + fresh scores 100 (OHLCV coverage no longer counts in v1.1.0)", () => {
    const s = computeDC(
      { fieldsPresent: 6, fieldsTotal: 6, ohlcvPointsPresent: 100, ohlcvPointsRequested: 100, sourceKind: "live", dataAgeSeconds: 0 },
      ref,
    );
    expect(s.value).toBe(100);
  });

  it("mock source caps trust at 0.3", () => {
    const s = computeDC(
      { fieldsPresent: 6, fieldsTotal: 6, ohlcvPointsPresent: 100, ohlcvPointsRequested: 100, sourceKind: "mock", dataAgeSeconds: 0 },
      ref,
    );
    // v1.1.0: 100*(0.35+0.2*0.3+0.2)/0.75 = 81.33 (coverage removed)
    expect(s.value).toBeCloseTo(81.33, 2);
  });

  it("freshness decays to 0 after 60 minutes", () => {
    const s = computeDC(
      { fieldsPresent: 6, fieldsTotal: 6, ohlcvPointsPresent: 0, ohlcvPointsRequested: 0, sourceKind: "live", dataAgeSeconds: 3600 },
      ref,
    );
    expect(s.components.freshness).toBe(0);
  });
});

describe("MQS — Market Quality Score", () => {
  it("momentum score: neutral 50, +30% -> 80, -80% -> 0 (clamped)", () => {
    expect(momentumScore(0)).toBe(50);
    expect(momentumScore(30)).toBe(80);
    expect(momentumScore(-80)).toBe(0);
    expect(momentumScore(null)).toBeNull();
  });

  it("weighted composite with all components (v1.1.0: no ACS in MQS)", () => {
    const s = computeMQS({ lhs: 80, vqs: 60, priceChange24hPct: 10, dc: 90 }, ref);
    // MS = 60; (0.30*80 + 0.25*60 + 0.15*60 + 0.10*90) / 0.8 = 57 / 0.8 = 71.25
    expect(s.value).toBe(71.25);
  });

  it("renormalizes weights when components are missing", () => {
    const s = computeMQS({ lhs: 80, vqs: null, priceChange24hPct: null, dc: null }, ref);
    expect(s.value).toBe(80);
  });

  it("is null when nothing is available", () => {
    expect(
      computeMQS({ lhs: null, vqs: null, priceChange24hPct: null, dc: null }, ref).value,
    ).toBeNull();
  });
});

describe("Survival Rate", () => {
  it("N_t / N_0 * 100", () => {
    const s = computeSurvivalRate(
      { cohortId: "2026-12-01", alivePools: 23, totalPools: 100, survivalThresholdUsd: 1000, ageDays: 7 },
      ref,
    );
    expect(s.value).toBe(23);
  });

  it("is null when the cohort is empty (N_0 = 0)", () => {
    const s = computeSurvivalRate(
      { cohortId: "2026-12-01", alivePools: 0, totalPools: 0, survivalThresholdUsd: 1000, ageDays: 7 },
      ref,
    );
    expect(s.value).toBeNull();
  });
});

describe("scorePool — end-to-end pool scoring", () => {
  const pool: NormalizedPool = {
    address: "So11111111111111111111111111111111111111112",
    name: "TEST / SOL",
    dexId: "raydium",
    baseTokenId: "solana",
    quoteTokenId: "solana",
    poolCreatedAt: "2026-12-01T00:00:00.000Z",
    priceUsd: 1.2,
    fdvUsd: 1_200_000,
    marketCapUsd: 1_200_000,
    reserveUsd: 100_000,
    volume24hUsd: 50_000,
    priceChange24hPct: 10,
    priceChange1hPct: 1,
    txns24hBuys: 120,
    txns24hSells: 80,
    source: "/onchain/networks/solana/new_pools?page=1",
    fetchedAt: new Date().toISOString(),
  };

  it("produces a full score set with formula version and refs", () => {
    const set = scorePool(pool, {
      peerTurnovers: [0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9, 1.0],
      hourlyVolumesUsd: [2000, 2100, 1900, 2050, 2000, 1950],
      ohlcvPointsPresent: 24,
      ohlcvPointsRequested: 24,
      sourceKind: "live",
    });
    expect(set.formula_version).toBe("1.1.0");
    expect(set.lhs.value).not.toBeNull();
    expect(set.vqs.value).not.toBeNull();
    expect(set.acs.value).not.toBeNull();
    expect(set.hypeGap.value).not.toBeNull();
    expect(set.dc.value).not.toBeNull();
    expect(set.mqs.value).not.toBeNull();
    expect(set.mqs.input_ref.subject).toBe(pool.address);
  });

  it("returns nulls (not zeros) for an empty pool", () => {
    const empty: NormalizedPool = { ...pool, reserveUsd: null, volume24hUsd: null, priceChange24hPct: null, poolCreatedAt: null };
    const set = scorePool(empty, { sourceKind: "live" });
    expect(set.lhs.value).toBeNull();
    expect(set.vqs.value).toBeNull();
    expect(set.acs.value).toBeNull();
    expect(set.hypeGap.value).toBeNull();
  });
});

describe("poolAgeDays", () => {
  it("computes whole-day age and returns null for missing dates", () => {
    expect(poolAgeDays("2026-12-01T00:00:00.000Z", new Date("2026-12-03T00:00:00.000Z"))).toBe(2);
    expect(poolAgeDays(null)).toBeNull();
    expect(poolAgeDays("not-a-date")).toBeNull();
  });
});
