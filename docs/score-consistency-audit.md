# Score Consistency Audit — Phase 5a (3 Dec 2026)

Audit of the ChatGPT 2.0 finding: the same pool shows different scores on
Discover vs pool detail. Verified live 3 Dec 2026 ~22:29 WIB, before the fix.

## Before numbers (live, back-to-back)

| Pool | List MQS | Detail MQS | List VQS | Detail VQS | List DC | Detail DC | LHS/HG |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHYLAX / SOL (`GSzGvL…`) | 57.58 | 57.77 | null | null | 75 | 76.04 | identical |
| RICK / SOL (`Erdmip…`) | 47.04 | 47.17 | 50 | 50 | 75 | 76.04 | identical |
| EXP / SOL (`2hipyN…`) | 57.61 | 46.22 | 86.84 | 50.0 | 75 | 76.04 | identical |

EXP / SOL is the smoking gun: VQS 86.84 on the list, exactly 50.0 on detail,
MQS 57.61 vs 46.22. LHS and Hype Gap were already identical (same pool fields).

## Root causes (all in the scoring call sites, not the formulas)

1. **VQS peer set differs per path** — `lib/analytics/vqs.ts` defines
   `VQS = 100 * PeerPercentile(Turnover)`, but the peer set is supplied by
   each caller:
   - List paths (`lib/pools/load-pools.ts` `scoreAll`): turnovers of the pools
     in *that* list call. Discover uses limit 20, Command Center limit 10,
     trending its own 5-pool set, API `?limit=N` whatever N the caller asked
     for. Same pool, different peer set, different VQS (and MQS via its 0.25
     weight).
   - Detail paths (`app/discover/page.tsx` `loadPoolDetail`,
     `app/api/v1/pools/[address]/route.ts`, `app/api/v1/pools/[address]/history/route.ts`
     seed snapshot): peer set is the singleton `[own turnover]`.
     `peerPercentile(x, [x]) = (0 + 0.5*1)/1 * 100 = 50.0` — detail VQS is
     **always exactly 50.0** whenever turnover exists. The Discover footer
     even documented this: "VQS is a peer percentile inside this page's pool
     set".
   - Research (`lib/research/evidence.ts`): peer set is all *tracked* pools
     in the local registry (a third, different set); the seed snapshot there
     scores with no peers at all, so VQS is null.
   - Collector (`lib/survival/collector.ts`): peer set is the snapshot batch
     (up to 30 detail-fetched pools) — a fourth set.
2. **DC differs list vs detail** — `lib/analytics/data-confidence.ts`
   counts OHLCV coverage (0.25 weight). The list never fetches OHLCV
   (`ohlcvPointsRequested = 0` → coverage 0 → DC 75 with full fields, live,
   fresh). Detail fetches 24 hourly candles (1 present → coverage 1/24 →
   DC 76.04). Same pool, different DC, different MQS (0.10 weight).
3. **ACS only exists on detail** — `lib/analytics/acs.ts` needs hourly
   volumes. The list passes none (ACS null); detail passes candles (ACS
   value when ≥ 2 points). MQS includes ACS at 0.20 weight with
   renormalization, so MQS is computed over a different component set per
   path — even when VQS/DC happen to agree.
4. **No shared run clock** — every `scoreMeta()` call stamps
   `calculated_at = new Date()`, `poolAgeDays` defaults to `new Date()`,
   and `dataAgeSeconds` uses `Date.now()`. Two scorings seconds apart get
   different timestamps and (slightly) different freshness/age inputs, so
   even the same path is not reproducible run-to-run.

## Fix (formula v1.1.0, see `lib/analytics/score-service.ts`)

Principle enforced: **one pool + one snapshot + one formula version = one
result on every path.** `lib/analytics/score-service.ts` is the single
scoring entry point used by the list loaders, detail routes, history seed,
research evidence, and the collector.

- **Canonical peer group.** VQS is now a percentile against the pools of
  one fixed discovery query — `GET /onchain/pools/megafilter?page=1&
  networks=solana&sort=pool_created_at_desc` — fetched once per UTC-minute
  bucket and cached in-process. Identity: `peer_group_id =
  pg_<sha256-16(query params, bucket, sorted member addresses)>`, carried on
  every score set with `peer_group_size` and `score_snapshot_id`
  (`ss_<sha256-16(address, pool fetchedAt, formula version, peer group id,
  OHLCV points present, reserve change)>`). List, detail, trending, research
  and collector all score against this group; the list is scored from the
  full discovery page before slicing to the display limit, so limit 10 vs 20
  no longer changes VQS.
- **MQS v1.1.0 drops ACS from the composite.** ACS needs hourly OHLCV, which
  the list context cannot fetch per pool (20 extra calls per page view).
  ACS stays as a standalone diagnostic on pool detail (value + null reason).
  MQS = 0.30·LHS + 0.25·VQS + 0.15·MS + 0.10·DC, renormalized over available.
- **DC v1.1.0 drops the OHLCV-coverage component** for the same reason.
  DC = 100·(0.35·completeness + 0.20·source trust + 0.20·freshness) / 0.75.
  OHLCV points are still recorded in the score inputs for traceability and
  shown on detail as a diagnostic ("OHLCV candles n / 24").
- **One run clock.** A scoring run shares a single `asOf` timestamp:
  `calculated_at` is identical across all scores in a set, pool age is
  rounded to 3 decimals (days), data age is quantized to whole minutes.
- **Score kinds.** VQS is a percentile (labelled "percentile vs N peers");
  LHS / ACS / DC / MQS are absolute (0–100); Hype Gap is a difference
  (−100…100). Kind is carried on every score (`kind` field) and labelled in
  the UI and API.

## What "consistent" means now (and its honest limit)

Same pool snapshot + same peer group + same formula version → byte-identical
score values on every path (covered by `score-consistency.test.ts`).
Live, the list and detail fetch the pool at different moments, so their
`fetchedAt` (and therefore `score_snapshot_id` and `calculated_at`) can
differ; when the underlying pool fields are unchanged inside the same
UTC-minute peer-group bucket, values, `formula_version`, `peer_group_id`
and the `calculated_at` bucket are identical. If a new pool appears
mid-minute the group — and its id — changes; the id makes that visible
instead of silent.
