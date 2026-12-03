// Vitest unit tests for the Phase 2 survival engine.
// Every rule is tested against hand-computed values: status classification,
// the four-timestamp distinction, cohort bucketing, and checkpoint math.

import { describe, expect, it } from "vitest";
import {
  ageBucket,
  ageDays,
  buildPoolHistory,
  buildSurvivalSummary,
  classifyPoolStatus,
  median,
} from "../cohorts";
import { cohortKindFor } from "../registry";
import type { LocalSnapshot } from "../../store/local-snapshots";
import type { PoolRecord } from "../types";

const NOW = new Date("2026-12-03T20:00:00.000Z");

function record(overrides: Partial<PoolRecord> = {}): PoolRecord {
  return {
    address: "Pool111111111111111111111111111111111111111",
    name: "TEST / SOL",
    dexId: "raydium",
    baseTokenId: "solana_TestToken",
    quoteTokenId: "solana_So11111111111111111111111111111111111111112",
    createdOn: "2026-12-03T10:00:00.000Z",
    firstSeenAt: "2026-12-03T10:05:00.000Z",
    lastSnapshotAt: "2026-12-03T19:55:00.000Z",
    lastActiveAt: "2026-12-03T19:55:00.000Z",
    lastTradeAt: null,
    latestReserveUsd: 50_000,
    latestVolume24hUsd: 10_000,
    latestTxns24h: 42,
    snapshotCount: 3,
    cohortKind: "full-observation",
    status: "survived",
    statusReason: "test",
    statusUpdatedAt: "2026-12-03T19:55:00.000Z",
    ...overrides,
  };
}

function snapshot(
  address: string,
  fetchedAt: string,
  pool: {
    reserveUsd?: number | null;
    volume24hUsd?: number | null;
    priceUsd?: number | null;
    txns24hBuys?: number | null;
    txns24hSells?: number | null;
  },
): LocalSnapshot {
  return {
    kind: "pool_snapshot",
    address,
    fetchedAt,
    source: "/onchain/networks/solana/pools/" + address,
    payload: { pool: { address, ...pool }, scores: {} },
  };
}

describe("classifyPoolStatus — the four statuses", () => {
  it("survived: fresh snapshot, reserve above threshold, activity present", () => {
    const { status } = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-03T19:55:00.000Z", latestReserveUsd: 50_000, latestVolume24hUsd: 10_000, latestTxns24h: 42 },
      { now: NOW },
    );
    expect(status).toBe("survived");
  });

  it("inactive: reserve below the $1,000 survival threshold", () => {
    const { status, reason } = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-03T19:55:00.000Z", latestReserveUsd: 500, latestVolume24hUsd: 10_000, latestTxns24h: 42 },
      { now: NOW },
    );
    expect(status).toBe("inactive");
    expect(reason).toMatch(/below survival threshold/);
  });

  it("inactive: reserve fine but zero activity in 24h", () => {
    const { status } = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-03T19:55:00.000Z", latestReserveUsd: 50_000, latestVolume24hUsd: 0, latestTxns24h: 0 },
      { now: NOW },
    );
    expect(status).toBe("inactive");
  });

  it("insufficient: never snapshotted, or reserve/txns missing — never 0, never survived", () => {
    expect(
      classifyPoolStatus({ lastSnapshotAt: null, latestReserveUsd: null, latestVolume24hUsd: null, latestTxns24h: null }, { now: NOW }).status,
    ).toBe("insufficient");
    expect(
      classifyPoolStatus({ lastSnapshotAt: "2026-12-03T19:55:00.000Z", latestReserveUsd: null, latestVolume24hUsd: 10_000, latestTxns24h: 42 }, { now: NOW }).status,
    ).toBe("insufficient");
  });

  it("missing: no snapshot in the last 48h — and the reason says it is NOT a rug-pull claim", () => {
    const { status, reason } = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-01T10:00:00.000Z", latestReserveUsd: 50_000, latestVolume24hUsd: 10_000, latestTxns24h: 42 },
      { now: NOW },
    );
    expect(status).toBe("missing");
    expect(reason).toMatch(/not necessarily a rug pull/);
  });

  it("a snapshot 47h old is still decidable, 49h old is missing (48h boundary)", () => {
    const fresh47 = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-01T21:00:00.000Z", latestReserveUsd: 50_000, latestVolume24hUsd: 1, latestTxns24h: 1 },
      { now: NOW },
    );
    expect(fresh47.status).toBe("survived");
    const stale49 = classifyPoolStatus(
      { lastSnapshotAt: "2026-12-01T19:00:00.000Z", latestReserveUsd: 50_000, latestVolume24hUsd: 1, latestTxns24h: 1 },
      { now: NOW },
    );
    expect(stale49.status).toBe("missing");
  });
});

describe("the four timestamps are never conflated", () => {
  it("cohortKind is full-observation only when discovered within 1h of creation", () => {
    expect(cohortKindFor("2026-12-03T10:00:00.000Z", "2026-12-03T10:30:00.000Z")).toBe("full-observation");
    expect(cohortKindFor("2026-12-03T10:00:00.000Z", "2026-12-03T11:00:00.001Z")).toBe("prospective");
    expect(cohortKindFor("2026-12-03T10:00:00.000Z", "2026-12-04T10:00:00.000Z")).toBe("prospective");
    expect(cohortKindFor(null, "2026-12-03T10:05:00.000Z")).toBe("prospective");
  });

  it("ageDays uses createdOn, not firstSeenAt", () => {
    // Created 2 days ago, first seen 1 hour ago: age is 2 days, not 1 hour.
    expect(ageDays("2026-12-01T20:00:00.000Z", NOW)).toBeCloseTo(2, 5);
    expect(ageDays(null, NOW)).toBeNull();
  });

  it("ageBucket boundaries: 1d and 7d and 30d are the starts of the next bucket", () => {
    expect(ageBucket("2026-12-03T10:00:00.000Z", NOW)).toBe("0-1d");
    expect(ageBucket("2026-12-02T20:00:00.000Z", NOW)).toBe("1-7d");
    expect(ageBucket("2026-11-26T20:00:00.000Z", NOW)).toBe("7-30d");
    expect(ageBucket("2026-11-03T20:00:00.000Z", NOW)).toBe("30d+");
    expect(ageBucket(null, NOW)).toBe("unknown");
  });
});

describe("median", () => {
  it("odd count takes the middle, even count averages the middle two, empty is null", () => {
    expect(median([3000, 1000, 2000])).toBe(2000);
    expect(median([1000, 3000])).toBe(2000);
    expect(median([])).toBeNull();
  });
});

describe("buildSurvivalSummary — aggregation", () => {
  it("counts statuses, reports survival rate over decidable pools only, and medians reserves", () => {
    const records = [
      record({ address: "A1111111111111111111111111111111111111111", latestReserveUsd: 10_000, status: "survived" }),
      record({ address: "B1111111111111111111111111111111111111111", latestReserveUsd: 20_000, status: "survived" }),
      record({ address: "C1111111111111111111111111111111111111111", latestReserveUsd: 500, status: "inactive" }),
      record({ address: "D1111111111111111111111111111111111111111", latestReserveUsd: null, status: "insufficient" }),
      record({ address: "E1111111111111111111111111111111111111111", latestReserveUsd: 40_000, status: "missing" }),
    ];
    const summary = buildSurvivalSummary(records, [], { now: NOW });
    const bucket = summary.ageBuckets.find((b) => b.bucket === "0-1d")!;
    expect(bucket.total).toBe(5);
    expect(bucket.survived).toBe(2);
    expect(bucket.inactive).toBe(1);
    expect(bucket.insufficient).toBe(1);
    expect(bucket.missing).toBe(1);
    // Rate = 2 survived / (2 survived + 1 inactive) = 66.67 — insufficient
    // and missing pools are reported separately, never in the denominator.
    expect(bucket.survivalRate).toBeCloseTo(66.67, 1);
    // Median of [10000, 20000, 500, 40000] = (10000+20000)/2 = 15000.
    expect(bucket.medianReserveUsd).toBe(15_000);
    expect(summary.dataCoverage.poolsTracked).toBe(5);
    expect(summary.observationStartedAt).toBe("2026-12-03T10:05:00.000Z");
    expect(summary.note).toMatch(/Prospective observation only/);
  });

  it("survival rate is null when no pool is decidable", () => {
    const summary = buildSurvivalSummary(
      [record({ status: "insufficient", latestReserveUsd: null })],
      [],
      { now: NOW },
    );
    expect(summary.ageBuckets.find((b) => b.bucket === "0-1d")!.survivalRate).toBeNull();
  });

  it("groups by DEX and sorts by pool count", () => {
    const records = [
      record({ address: "A1111111111111111111111111111111111111111", dexId: "raydium", status: "survived" }),
      record({ address: "B1111111111111111111111111111111111111111", dexId: "raydium", status: "inactive" }),
      record({ address: "C1111111111111111111111111111111111111111", dexId: "pumpfun", status: "survived" }),
    ];
    const summary = buildSurvivalSummary(records, [], { now: NOW });
    expect(summary.byDex[0].dexId).toBe("raydium");
    expect(summary.byDex[0].total).toBe(2);
    expect(summary.byDex[0].survivalRate).toBe(50);
    expect(summary.byDex[1].dexId).toBe("pumpfun");
  });

  it("creation cohorts: day-1 checkpoint matures from real snapshots, day-7/30 stay pending", () => {
    const addr = "A1111111111111111111111111111111111111111";
    const members = [
      record({
        address: addr,
        createdOn: "2026-12-01T00:00:00.000Z",
        firstSeenAt: "2026-12-01T00:10:00.000Z",
        cohortKind: "full-observation",
      }),
    ];
    const snaps = [
      snapshot(addr, "2026-12-01T12:00:00.000Z", { reserveUsd: 50_000, volume24hUsd: 5_000, txns24hBuys: 10, txns24hSells: 5 }),
      snapshot(addr, "2026-12-02T12:00:00.000Z", { reserveUsd: 60_000, volume24hUsd: 6_000, txns24hBuys: 12, txns24hSells: 6 }),
    ];
    const summary = buildSurvivalSummary(members, snaps, { now: NOW });
    expect(summary.creationCohorts).toHaveLength(1);
    const cohort = summary.creationCohorts[0];
    expect(cohort.cohortDate).toBe("2026-12-01");
    expect(cohort.cohortKind).toBe("full-observation");
    // Day 1: earliest snapshot at age >= 1d is the Dec 2 one (alive) -> 100%.
    expect(cohort.checkpoints.day1.maturity).toBe("matured");
    expect(cohort.checkpoints.day1.survivalRate).toBe(100);
    expect(cohort.checkpoints.day1.survived).toBe(1);
    // Day 7 / 30: cohort is only ~2.8 days old -> pending, nothing claimed.
    expect(cohort.checkpoints.day7.maturity).toBe("pending");
    expect(cohort.checkpoints.day7.survivalRate).toBeNull();
    expect(cohort.checkpoints.day30.maturity).toBe("pending");
    expect(cohort.checkpoints.day30.survivalRate).toBeNull();
  });

  it("a pool discovered a day after launch makes its cohort prospective", () => {
    const members = [
      record({
        createdOn: "2026-12-01T00:00:00.000Z",
        firstSeenAt: "2026-12-02T00:00:00.000Z",
        cohortKind: "prospective",
      }),
    ];
    const summary = buildSurvivalSummary(members, [], { now: NOW });
    expect(summary.creationCohorts[0].cohortKind).toBe("prospective");
  });
});

describe("buildPoolHistory — per-pool timeline", () => {
  it("returns points newest first with status and age at each snapshot", () => {
    const addr = "A1111111111111111111111111111111111111111";
    const rec = record({ address: addr, createdOn: "2026-12-03T00:00:00.000Z" });
    const snaps = [
      snapshot(addr, "2026-12-03T01:00:00.000Z", { reserveUsd: 500, volume24hUsd: 100, txns24hBuys: 1, txns24hSells: 0 }),
      snapshot(addr, "2026-12-03T19:00:00.000Z", { reserveUsd: 50_000, volume24hUsd: 10_000, txns24hBuys: 20, txns24hSells: 22 }),
    ];
    const history = buildPoolHistory(rec, snaps);
    expect(history.snapshotsTotal).toBe(2);
    expect(history.points[0].observedAt).toBe("2026-12-03T19:00:00.000Z");
    expect(history.points[0].statusAtSnapshot).toBe("survived");
    expect(history.points[0].ageDaysAtSnapshot).toBeCloseTo(19 / 24, 5);
    expect(history.points[1].statusAtSnapshot).toBe("inactive"); // $500 reserve
    expect(history.points[1].ageDaysAtSnapshot).toBeCloseTo(1 / 24, 5);
  });
});
