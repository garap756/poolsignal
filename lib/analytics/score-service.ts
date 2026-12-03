// PoolSignal — single score service (Phase 5a, formula v1.1.0).
//
// THE rule: one pool + one snapshot + one formula version = one result on
// every page. Before this service, each caller built its own VQS peer set
// (list call's pools, detail's singleton [self] -> VQS always 50.0,
// research's tracked registry, collector's batch), so the same pool scored
// differently on Discover vs detail (see docs/score-consistency-audit.md).
// Every scoring path in the app must go through scorePoolCanonical /
// scoreManyCanonical below — never call scorePool with an ad-hoc
// peerTurnovers list for user-facing scores.

import { computeTurnover } from "./vqs";
import { scorePool, type PoolScoreSet, type ScorePoolOptions } from "./index";
import { sha16Hex } from "./types";
import type { NormalizedPool } from "../coingecko/adapter";

/**
 * The canonical discovery query whose result set IS the peer group.
 * Fixed parameters: megafilter page 1, newest first, Solana only. The
 * same query backs Discover, Command Center, the pools API and the detail
 * views, so the peer group does not depend on which page — or which
 * `limit=` — asked for it.
 */
export const CANONICAL_PEER_QUERY = {
  endpoint: "/onchain/pools/megafilter",
  page: 1,
  networks: "solana",
  sort: "pool_created_at_desc",
} as const;

/** UTC-minute bucket of an ISO timestamp ("2026-12-03T22:31"). */
export function utcMinuteBucket(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "invalid";
  return iso.slice(0, 16);
}

export interface CanonicalPeerGroup {
  /** pg_<sha256-16(query, bucket, sorted address + turnover observations)> */
  id: string;
  /** Which query produced the group ("megafilter" or "mock"). */
  query: "megafilter" | "mock";
  /** UTC-minute bucket of the discovery fetch. */
  bucket: string;
  /** Discovery fetch time (ISO). */
  fetchedAt: string;
  size: number;
  /** Member pool addresses, discovery order. */
  memberAddresses: string[];
  /** Turnovers (volume24h / reserve) of the members, discovery order. */
  turnovers: number[];
}

/**
 * Build the canonical peer group from a discovery result page.
 * The id hashes the query, UTC-minute bucket, and sorted address/turnover
 * observations. A same-member pool page whose turnover changes must form
 * a new peer group because it can change every member's VQS.
 */
export function buildPeerGroup(
  pools: NormalizedPool[],
  fetchedAt: string,
  query: CanonicalPeerGroup["query"] = "megafilter",
): CanonicalPeerGroup {
  const bucket = utcMinuteBucket(fetchedAt);
  const observations = pools.map((pool) => ({
    address: pool.address,
    turnover: computeTurnover(pool.volume24hUsd, pool.reserveUsd),
  }));
  const memberAddresses = observations.map((item) => item.address);
  const turnovers = observations
    .map((item) => item.turnover)
    .filter((turnover): turnover is number => turnover !== null);
  const canonicalObservations = observations.sort((a, b) =>
    a.address.localeCompare(b.address),
  );
  return {
    id: `pg_${sha16Hex({
      query,
      params: { ...CANONICAL_PEER_QUERY },
      bucket,
      members: canonicalObservations,
    })}`,
    query,
    bucket,
    fetchedAt,
    size: pools.length,
    memberAddresses,
    turnovers,
  };
}

/** An empty peer group (canonical query failed): VQS is null, honestly. */
export function emptyPeerGroup(fetchedAt: string): CanonicalPeerGroup {
  return buildPeerGroup([], fetchedAt, "megafilter");
}

export interface CanonicalScoreOptions extends Omit<ScorePoolOptions, "peerTurnovers" | "peerGroup" | "now"> {
  /** Run clock shared by one scoring run. Defaults to now. */
  now?: Date;
}

/**
 * Score one pool against the canonical peer group. This is the detail /
 * research / history path: same pool + same group + same formula = the
 * same scores the list shows.
 */
export function scorePoolCanonical(
  pool: NormalizedPool,
  peerGroup: CanonicalPeerGroup,
  options: CanonicalScoreOptions = {},
): PoolScoreSet {
  return scorePool(pool, { ...options, peerGroup });
}

/**
 * Score a whole list against ONE canonical peer group with ONE run clock.
 * This is the Discover / Command Center / pools-API path: the group is
 * built from the full discovery page BEFORE slicing to the display limit,
 * so limit 10 vs 20 shows identical scores for the same pool.
 */
export function scoreManyCanonical(
  pools: NormalizedPool[],
  peerGroup: CanonicalPeerGroup,
  options: CanonicalScoreOptions = {},
): Array<{ pool: NormalizedPool; scores: PoolScoreSet }> {
  const now = options.now ?? new Date();
  return pools.map((pool) => ({
    pool,
    scores: scorePool(pool, { ...options, peerGroup, now }),
  }));
}

/** Human label for a score kind, used in the UI. */
export function scoreKindLabel(kind: string | undefined, peerGroupSize: number): string {
  if (kind === "percentile") return `percentile vs ${peerGroupSize} peers`;
  if (kind === "difference") return "difference";
  return "absolute";
}
