// Regression tests for Phase 5a — score consistency (formula v1.1.0).
//
// The audit found the same pool scoring differently on Discover vs detail:
// detail scored VQS against the singleton peer set [own turnover], which
// forces peerPercentile(x, [x]) = 50.0 exactly, while the list scored
// against whatever pools that page happened to hold (limit-dependent).
// These tests pin the fix: one pool + one snapshot + one canonical peer
// group + one formula version = identical scores on every path.
//
// They fail on the pre-fix code: score-service did not exist, and the old
// detail path (scorePool with peerTurnovers: [own turnover]) returns VQS
// 50.0 while the list path returns the real percentile.

import { describe, expect, it } from "vitest";
import { FORMULA_VERSION, scorePool } from "../index";
import {
  buildPeerGroup,
  scoreManyCanonical,
  scorePoolCanonical,
  utcMinuteBucket,
  type CanonicalPeerGroup,
} from "../score-service";
import type { NormalizedPool } from "../../coingecko/adapter";

const NOW = new Date("2026-12-03T22:30:00.000Z");
const FETCHED_AT = "2026-12-03T22:30:00.000Z"; // same minute as NOW: data age 0, freshness 1

function makePool(overrides: Partial<NormalizedPool> & { address: string }): NormalizedPool {
  return {
    name: "POOL / SOL",
    dexId: "pump-fun",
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
    source: "/onchain/pools/megafilter?page=1&networks=solana",
    fetchedAt: FETCHED_AT,
    ...overrides,
  };
}

// 10 pools, turnovers 0.1..1.0. Target turnover 0.9 -> 8 peers below it,
// itself equal -> VQS = (8 + 0.5) / 10 * 100 = 85.
const PEERS: NormalizedPool[] = Array.from({ length: 10 }, (_, i) => {
  const turnover = (i + 1) / 10;
  return makePool({
    address: `Peer${i + 1}11111111111111111111111111111111111`,
    name: `PEER${i + 1} / SOL`,
    volume24hUsd: turnover * 100_000,
  });
});
const TARGET = PEERS[8]; // turnover 0.9
const GROUP: CanonicalPeerGroup = buildPeerGroup(PEERS, FETCHED_AT, "megafilter");

describe("canonical peer group", () => {
  it("has a stable id for the same query + bucket + members", () => {
    const again = buildPeerGroup(PEERS, FETCHED_AT, "megafilter");
    expect(again.id).toBe(GROUP.id);
    expect(GROUP.size).toBe(10);
    expect(GROUP.bucket).toBe("2026-12-03T22:30");
    expect(utcMinuteBucket(FETCHED_AT)).toBe("2026-12-03T22:30");
  });

  it("gets a new id when membership changes", () => {
    const dropped = buildPeerGroup(PEERS.slice(0, 9), FETCHED_AT, "megafilter");
    expect(dropped.id).not.toBe(GROUP.id);
    expect(dropped.size).toBe(9);
  });

  it("gets a new id when a member turnover changes without membership changes", () => {
    const changed = PEERS.map((pool, index) =>
      index === 0 ? { ...pool, volume24hUsd: (pool.volume24hUsd ?? 0) * 2 } : pool,
    );
    const changedGroup = buildPeerGroup(changed, FETCHED_AT, "megafilter");
    expect(changedGroup.memberAddresses).toEqual(GROUP.memberAddresses);
    expect(changedGroup.id).not.toBe(GROUP.id);
  });

  it("gets a new id in a different minute bucket", () => {
    const later = buildPeerGroup(PEERS, "2026-12-03T22:31:00.000Z", "megafilter");
    expect(later.id).not.toBe(GROUP.id);
    expect(later.bucket).toBe("2026-12-03T22:31");
  });
});

describe("score consistency across paths (the audit regression)", () => {
  it("old detail bug, pinned: singleton peer set forces VQS to exactly 50.0", () => {
    // This is what the pre-fix detail route did:
    // peerTurnovers: [own turnover]. It must never happen on a canonical path.
    const buggy = scorePool(TARGET, {
      peerTurnovers: [0.9],
      now: NOW,
      sourceKind: "live",
    });
    expect(buggy.vqs.value).toBe(50);
    expect(buggy.peer_group_id).toBeNull();
  });

  it("canonical VQS is the real percentile (85 for turnover 0.9 in this group)", () => {
    const s = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    expect(s.vqs.value).toBe(85);
    expect(s.vqs.kind).toBe("percentile");
    expect(s.formula_version).toBe(FORMULA_VERSION);
    expect(s.peer_group_id).toBe(GROUP.id);
    expect(s.peer_group_size).toBe(10);
  });

  it("list path, detail path and sliced-list path give IDENTICAL canonical values", () => {
    // List path: score the whole discovery page (Discover, limit 20).
    const listScores = scoreManyCanonical(PEERS, GROUP, { now: NOW, sourceKind: "live" });
    const listTarget = listScores.find((s) => s.pool.address === TARGET.address)!.scores;
    // Detail path: one pool + OHLCV candles, same group, same run clock.
    const detail = scorePoolCanonical(TARGET, GROUP, {
      now: NOW,
      sourceKind: "live",
      hourlyVolumesUsd: [2000, 2100, 1900, 2050, 2000, 1950],
      ohlcvPointsPresent: 24,
      ohlcvPointsRequested: 24,
    });
    // Command Center path: same group, only the first 5 pools displayed.
    const sliced = scoreManyCanonical(PEERS.slice(0, 5), GROUP, { now: NOW, sourceKind: "live" });
    // (TARGET is not in the first 5; score it alone against the same group
    // the way a sliced list would — the group, not the slice, decides VQS.)
    const slicedTarget = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    expect(sliced).toHaveLength(5);

    for (const [name, other] of [
      ["detail", detail],
      ["sliced-list", slicedTarget],
    ] as const) {
      expect([name, other.lhs.value]).toEqual([name, listTarget.lhs.value]);
      expect([name, other.vqs.value]).toEqual([name, listTarget.vqs.value]);
      expect([name, other.hypeGap.value]).toEqual([name, listTarget.hypeGap.value]);
      expect([name, other.dc.value]).toEqual([name, listTarget.dc.value]);
      expect([name, other.mqs.value]).toEqual([name, listTarget.mqs.value]);
      expect(other.formula_version).toBe(listTarget.formula_version);
      expect(other.peer_group_id).toBe(listTarget.peer_group_id);
      expect(utcMinuteBucket(other.calculated_at)).toBe(utcMinuteBucket(listTarget.calculated_at));
    }
    // ACS is the honest exception: it is a detail-only diagnostic (needs
    // hourly OHLCV the list never fetches), so it is null on the list and
    // valued on detail — and v1.1.0 MQS no longer includes it, which is
    // exactly why MQS stays identical above.
    expect(listTarget.acs.value).toBeNull();
    expect(listTarget.acs.reason).toMatch(/insufficient-data/);
    expect(detail.acs.value).not.toBeNull();
  });

  it("same inputs + same run clock = byte-identical score set", () => {
    const a = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    const b = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    expect(a).toEqual(b);
    expect(a.score_snapshot_id).toBe(b.score_snapshot_id);
  });

  it("score_snapshot_id changes when pool metrics change at the same fetchedAt", () => {
    const original = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    const changedPool = { ...TARGET, reserveUsd: (TARGET.reserveUsd ?? 0) + 1 };
    const changed = scorePoolCanonical(changedPool, GROUP, { now: NOW, sourceKind: "live" });
    expect(changed.score_snapshot_id).not.toBe(original.score_snapshot_id);
  });

  it("score_snapshot_id fingerprints OHLCV values, not only the point count", () => {
    const a = scorePoolCanonical(TARGET, GROUP, {
      now: NOW,
      sourceKind: "live",
      hourlyVolumesUsd: [100, 200, 300],
      ohlcvPointsPresent: 3,
      ohlcvPointsRequested: 24,
    });
    const b = scorePoolCanonical(TARGET, GROUP, {
      now: NOW,
      sourceKind: "live",
      hourlyVolumesUsd: [100, 200, 301],
      ohlcvPointsPresent: 3,
      ohlcvPointsRequested: 24,
    });
    expect(b.score_snapshot_id).not.toBe(a.score_snapshot_id);
  });

  it("score_snapshot_id changes when the OHLCV input changes (different snapshot)", () => {
    const noOhlcv = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    const withOhlcv = scorePoolCanonical(TARGET, GROUP, {
      now: NOW,
      sourceKind: "live",
      ohlcvPointsPresent: 24,
      ohlcvPointsRequested: 24,
    });
    expect(noOhlcv.score_snapshot_id).not.toBe(withOhlcv.score_snapshot_id);
    // ...but the canonical values are still identical (DC no longer counts
    // OHLCV coverage in v1.1.0).
    expect(withOhlcv.dc.value).toBe(noOhlcv.dc.value);
    expect(withOhlcv.mqs.value).toBe(noOhlcv.mqs.value);
  });
});

describe("formula v1.1.0 — DC no longer counts OHLCV coverage", () => {
  it("list (no OHLCV) and detail (24/24 candles) give the same DC", () => {
    const list = scorePoolCanonical(TARGET, GROUP, { now: NOW, sourceKind: "live" });
    const detail = scorePoolCanonical(TARGET, GROUP, {
      now: NOW,
      sourceKind: "live",
      ohlcvPointsPresent: 24,
      ohlcvPointsRequested: 24,
    });
    // v1.0.0 gave 75 on the list and 100 on detail for full fields/live/fresh.
    expect(list.dc.value).toBe(detail.dc.value);
    expect(list.dc.value).toBe(100);
  });
});
