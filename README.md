# PoolSignal — Solana Long-Tail Market Intelligence

**Discover. Analyze. Verify. Publish.**

PoolSignal answers one question about every new Solana token: *is the rally backed
by real liquidity?* It scores new pools on Liquidity Survival, Market Quality, and
Hype Gap — every number traceable to its CoinGecko source endpoint and fetch time.

PoolSignal is **market intelligence, not a trading bot, not a price dashboard, and
not investment advice.** It never trades, never holds funds, and never invents a
number: a score is `null` when its data is missing, never `0`.

## Competition (verified from the live listing)

- **Competition:** Superteam Earn — "Long Tail: Analytics, Data & Media with
  CoinGecko Data"
  (https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data/)
- **Verified 3 Dec 2026** (listing page fetched live + Solana Compass cross-check):
  - **Submit deadline: 15 Dec 2026, 23:59 UTC** (16 Dec 2026, 06:59 WIB)
  - **Results: 22 Dec 2026**
  - **Prizes (this track):** 1st $3,000 USDC + 1-year CoinGecko API Lite plan
    (worth $5,988); 2nd $2,000 USDC + Lite plan; 3rd $1,250 USDC + Lite plan;
    4th–5th 1-year Analyst plan (worth $1,548, no cash)
  - **Free Analyst key:** claim via the listing's access form by
    **12 Dec 2026, 23:59 UTC** — 500k calls, 500 RPM, free until 31 Dec 2026.
    Key terpasang di `.env` lokal (Pro API) dan terverifikasi: `ping` HTTP 200,
    megafilter HTTP 200.
  - **Eligibility:** project built during the hackathon; CoinGecko API data must be
    core to the product; project must use Solana (onchain data, wallet, tx, or
    program); never commit API keys; leaked keys or fabricated results disqualify.
- **Status: Phase 4 (Polish + deploy + submit) — in progress 3 Dec 2026.**
  Lint clean (0 errors), 67/67 tests pass, devnet Memo proof sent and verified
  live (see "Verification (Phase 3)" below). See "How Solana is used" below.

## Run it locally (no paid key needed)

```bash
cp .env.example .env   # optional: add COINGECKO_API_KEY for the Pro API
npm install
npm test               # Vitest — analytics + survival + research + proof tests (67 tests)
npm run smoke:coingecko # live CoinGecko endpoint check (reports 429s, never fatal)
npm run collect:snapshots # one snapshot run: discovery + tracked snapshots + trades
npm run smoke:proof    # devnet Memo proof smoke test (needs devnet SOL from the faucet)
npm run dev            # http://localhost:3000
npm run build && npm start
```

Snapshot collection feeds the survival cohorts. Intended cadence: discovery
every 2 minutes, snapshot every 5 minutes — run `npm run collect:snapshots`
from a local cron, or trigger `POST /api/v1/jobs/snapshot` from a scheduler
(Vercel Cron in Phase 4). Each full run costs ~36 CoinGecko calls (1 discovery
+ up to 30 pool details + 5 trades) and stops early as "partial" on a 429.
Snapshots are deduplicated per pool + UTC minute. `GET /api/v1/jobs/snapshot`
reports the last run. When `POOLSIGNAL_JOB_SECRET` is set, POST requires it
as the `x-job-secret` header (or `?secret=`).

Without a key the app uses the public CoinGecko API (5–15 calls/min). With
`COINGECKO_API_KEY` set it uses the Pro API (`https://pro-api.coingecko.com/api/v3`)
with the `x-cg-pro-api-key` header. The key is server-only: it never reaches the
browser, never appears in logs, and never goes in a URL. `.env` is gitignored.

## Demo video

`demo/poolsignal-demo.mp4` — **138.7 seconds** (limit: 180), 1280x900, H.264 +
AAC, English narration. Segments follow the blueprint: problem + solution
(0:00), Pool Discovery (0:25), Liquidity Intelligence (0:55), Survival
Analytics (1:30), AI Research Report (2:00), Solana Proof (2:25), live app +
GitHub (2:45). Visuals are real screenshots of the running app with slow
Ken Burns motion; narration script in `demo/narration.md`. Upload the file to
YouTube / Loom / X for the submission link (not yet uploaded).

## Screenshots

Taken 3 Dec 2026 from the running app (local dev server, live CoinGecko Pro data):

![Command Center](public/screenshots/home.png)
![Discover](public/screenshots/discover.png)
![Liquidity Survival](public/screenshots/survival.png)
![Proof of Research](public/screenshots/proof.png)

## Architecture

```
app/                      Next.js App Router (server components)
  page.tsx                Command Center (/) — newest + trending pools, scores
  discover/page.tsx       Discover (/discover) — ranked new pools + pool detail
  api/v1/...              REST API (see below)
lib/coingecko/            Single server-only adapter (adapter.ts + types.ts)
lib/analytics/            Deterministic scoring engine (formula v1.1.0) + Vitest
lib/survival/             Snapshot collector + survival cohorts + registry (Phase 2)
lib/research/           Evidence-grounded research agents + validator (Phase 3)
lib/proof/              Canonical SHA-256 hashing + devnet Memo proof (Phase 3)
lib/pools/load-pools.ts   Live-first loader, labelled-mock fallback on 429
lib/db/schema.ts          Drizzle ORM schema (Postgres/Supabase, source of truth)
lib/store/                Local JSONL snapshot store (dev only, no Supabase needed)
lib/mock/pools.ts         Clearly-labelled mock pools (source: "mock")
drizzle/0001_phase1.sql   Matching Postgres migration
scripts/smoke-coingecko.ts Live endpoint smoke test
scripts/collect-snapshots.ts Snapshot collector CLI (npm run collect:snapshots)
scripts/proof-smoke-devnet.ts Devnet Memo proof smoke test (npm run smoke:proof)
app/survival/page.tsx     Survival dashboard (/survival) — cohorts 1/7/30d, by DEX
app/research/page.tsx     AI Research Lab (/research) — generate, inspect, approve, publish
app/proof/page.tsx        Proof of Research (/proof) — wallet connect, Memo sign, verify
app/api/v1/survival/route.ts      Cohort summary API
app/api/v1/pools/[address]/history/route.ts  Pool snapshot history API
app/api/v1/jobs/snapshot/route.ts Snapshot job trigger + status API
app/api/v1/research/generate/route.ts Research generation API (POST)
app/api/v1/reports/route.ts + [id]/route.ts + [id]/approve + [id]/publish
app/api/v1/proofs/prepare/route.ts + verify/route.ts  Devnet Memo proof APIs
```

Design tokens (dark professional terminal): bg `#101827`, surface `#172438`,
positive `#22C7A5`, warning `#F2B84B`, risk `#ED6877`, primary `#68A9FF`,
muted `#A1AFC2`, text `#F2F5F9`.

## API

Standard envelope: `{ success, data, error, meta: { provider: "coingecko", fetchedAt, source, dataKind } }`.
`dataKind` is `"live"` or `"mock"`. Error mapping: 400 bad input, 404 pool not
found, 429 CoinGecko rate limit, 502 upstream network failure, 503 upstream
unavailable, 500 internal.

| Route | Description |
|---|---|
| `GET /api/v1/system/health` | Service status + CoinGecko plan/key-configured flag (never the key) |
| `GET /api/v1/market/overview` | New-pool count, trending count, top 5 by MQS |
| `GET /api/v1/pools?limit=20` | Newest Solana pools, each with full score set |
| `GET /api/v1/pools/[address]` | Pool detail + 24 hourly OHLCV candles + scores; snapshots to `data/snapshots.jsonl` |
| `GET /api/v1/pools/[address]/history` | Snapshot history of one pool (record + per-point status); registers the pool live on first sight |
| `GET /api/v1/survival` | Liquidity survival summary: age buckets, by-DEX, creation cohorts with 1/7/30-day checkpoints |
| `GET /api/v1/jobs/snapshot` | Last collector run status + intended cadence |
| `POST /api/v1/jobs/snapshot` | Run one collection (body: `{mode, trackedLimit, discoveryLimit, tradesPerRun}`; optional job secret) |
| `POST /api/v1/research/generate` | Generate a research report for a pool (body: `{address, focus?}`; focus: overview \| liquidity \| survival \| risk) — returns draft report + validation result |
| `GET /api/v1/reports` | List report summaries (newest first) |
| `GET /api/v1/reports/[id]` | One full report (memo + findings + validation) |
| `POST /api/v1/reports/[id]/approve` | Draft → approved (refused when validation failed) |
| `POST /api/v1/reports/[id]/publish` | Approved → published (refused unless approved + validation passed) |
| `POST /api/v1/proofs/prepare` | Build the unsigned devnet Memo tx for a report (body: `{reportId, feePayer}`) — returns memo payload, SHA-256 hash, and base64 transaction |
| `POST /api/v1/proofs/verify` | Verify a Memo tx against a report via devnet RPC (body: `{reportId, signature}`) — saves the proof on the report when verified |

## How CoinGecko API is used

Single adapter, `lib/coingecko/adapter.ts`. Endpoints (CoinGecko API v3, Onchain):

| Method | Purpose |
|---|---|
| `getNewPools` — `GET /onchain/networks/solana/new_pools` | Newest pools (public fallback) |
| `getFilteredPools` — `GET /onchain/pools/megafilter?page=1&networks=solana` | Newest pools, filtered (Analyst only) |
| `getTrendingPools` — `GET /onchain/networks/solana/trending_pools` | Trending pools |
| `getPool` — `GET /onchain/networks/solana/pools/{address}` | Pool detail |
| `getPoolOHLCV` — `GET /onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` | Hourly candles for ACS |
| `getTokenPrice` — `GET /onchain/simple/networks/solana/token_price/{address}` | Token price |

Data attribution: "Market data by CoinGecko" in the footer, per-page data badges
(LIVE/MOCK + source endpoint + fetch time), and `meta.source` in every API
response. CoinGecko API docs: https://docs.coingecko.com

## Scoring formulas (v1.1.0, deterministic)

All scores carry `formula_version`, `calculated_at`, and input snapshot refs.
Null means insufficient data — never 0. Every score also carries `kind`
(`absolute`, `percentile`, or `difference`) and the score set carries
`score_snapshot_id`, `peer_group_id`, and `peer_group_size`.

**One pool + one snapshot + one formula version = one result on every page.**
Scores are computed by a single service (`lib/analytics/score-service.ts`)
against one canonical peer group: the pools of the fixed discovery query
`GET /onchain/pools/megafilter?page=1&networks=solana&sort=pool_created_at_desc`,
identified by `peer_group_id` (hash of query + UTC-minute bucket + member
addresses). Discover, Command Center, the pools API, pool detail, research
and the collector all use this group — the display limit (10 vs 20) and the
page no longer change a score. Full audit: `docs/score-consistency-audit.md`.

- **LHS — Liquidity Health Score (0–100):**
  `LHS = 0.35R + 0.25C + 0.20A + 0.20D`
  R = reserve depth (log10 scale, $1k→0, $1M→100); C = price-change stability
  (inverse of |24h change|, capped 50%); A = pool age (0d→0, 30d→100);
  D = depth stability (inverse of |24h reserve change|; Phase 1: unavailable,
  weight renormalized over the rest).
- **Turnover = Volume24h / ReserveUSD.**
  **VQS — Volume Quality Score (0–100, percentile):**
  `VQS = 100 × PeerPercentile(Turnover)` against the canonical peer group
  above. VQS is a *percentile*, not an absolute quality — it is labelled as
  such in the UI and API.
- **ACS — Activity Consistency Score (0–100):**
  `ACS = 100 × (1 − min(1, CV / CVcap))`, CV = std/mean of hourly volumes, CVcap = 2.
  ACS is a **detail-only diagnostic** since v1.1.0: it needs hourly OHLCV,
  which list context cannot fetch per pool, so it is no longer part of MQS.
- **Hype Gap (−100…100):** `HG = Momentum − LiquidityConfirmation`,
  Momentum = clamp(24h change, −100, 100), LiquidityConfirmation = LHS − 50.
  Positive = price running ahead of liquidity.
- **DC — Data Confidence (0–100):**
  `DC = 100 × (0.35F + 0.20S + 0.20T) / 0.75`,
  F = field completeness, S = source trust (live 1, cache 0.6,
  mock 0.3), T = freshness (decays to 0 over 60 min). OHLCV coverage no
  longer counts since v1.1.0 (list context cannot fetch it per pool);
  OHLCV points are still recorded in the score inputs and shown on detail.
- **MQS — Market Quality Score (0–100):**
  `MQS = 0.30 LHS + 0.25 VQS + 0.15 MS + 0.10 DC`,
  MS = momentum score, clamp(50 + 24h change, 0, 100).
  Missing components are skipped with weights renormalized.
- **Survival Rate (0–100%):** `SurvivalRate(t) = N_t / N_0 × 100` — pools in a
  cohort still above the reserve threshold at time t. Rate is computed over
  *decidable* pools only (survived + inactive); insufficient/missing pools are
  reported separately and never dilute the rate.

### Formula changelog

- **v1.1.0 (3 Dec 2026, Phase 5a — score consistency):** VQS peer group is
  now the canonical discovery cohort (was: the caller's page-local pool set;
  detail used the singleton [own turnover], forcing VQS to exactly 50.0).
  ACS removed from MQS (detail-only diagnostic now). DC drops the OHLCV
  coverage component (list vs detail gave 75 vs 76.04 for the same pool).
  One shared run clock per scoring run; pool age rounded to 3 decimals,
  data age quantized to whole minutes. Before/after numbers:
  EXP / SOL went from list VQS 86.84 / detail VQS 50.0 (MQS 57.61 vs 46.22)
  to identical scores on both paths.
- **v1.0.0 (3 Dec 2026, Phase 1):** initial formulas.

## Liquidity Survival (Phase 2)

Four timestamps describe a pool and are never conflated:

- **createdOn** — `pool_created_at` from CoinGecko (when the pool launched)
- **firstSeenAt** — first time PoolSignal discovered the pool
- **observedAt** — `fetchedAt` of one snapshot (when we observed it)
- **lastTradeAt** — latest trade `block_timestamp` from the trades endpoint
  (filled on a rotating subset, 5 pools per run; null until polled)

**Status of a pool** (from its latest snapshot; survival threshold $1,000 reserve):

- `survived` — fresh snapshot, reserve ≥ $1,000, activity present (txns or volume > 0)
- `inactive` — fresh snapshot, reserve below threshold or no activity in 24h
- `insufficient` — never snapshotted, or reserve/transaction fields missing
- `missing` — no snapshot in the last 48h (not detected recently)

`missing` is a data statement, not an accusation: the pool may be inactive,
delisted, or migrated. PoolSignal never calls a missing pool a rug pull.

**Cohorts:** age buckets 0–1d / 1–7d / 7–30d / 30d+ (from `createdOn`), survival
by DEX/launchpad, and creation-date cohorts with 1/7/30-day checkpoints. A
cohort is `full-observation` only when PoolSignal found the pool within 1 hour
of creation; otherwise it is `prospective` — survival is measured from
`firstSeenAt` onward and no earlier history is claimed. Checkpoints younger
than the cohort report `pending` with a null rate.

**Data limitation (honest):** observation started 3 Dec 2026, when the
collector first ran. Cohorts created before that date do not exist in this
data, and the 7-day / 30-day checkpoints only become observable prospectively
(earliest 10 Dec / 2 Jan). The dashboard says so instead of backfilling.

## AI Research (Phase 3)

Six lightweight agents in `lib/research/` read **only the evidence store**
(registry + snapshots + Analytics Engine scores + survival context) — no
other numbers exist for them:

- **Market** — 24h price/volume movement. **Liquidity** — reserve vs the
  $1,000 survival threshold, turnover, LHS. **Risk** — data gaps and thin
  history (never an audit, never "safe"). **Narrative** — the pool against
  its age-bucket and DEX survival cohorts. **Research** — the verdict
  (Strong / Improving / Weak / High volatility / Insufficient data) plus the
  Hype Gap read as a gap to investigate, never as proof of manipulation.
  **Media** — a shareable card restating the verdict only.

**Evidence Validator + Policy Gate** (`lib/research/validator.ts`) enforces
7 guardrails on every finding and on the memo text: (1) no number outside
the evidence store, (2) no restated score that differs from the Analytics
Engine, (3) no manipulation conclusion from high volume, (4) no security-audit
claim, (5) no price prediction as fact, (6) every conclusion carries a period
and a source, (7) no publish before validation passes (enforced by the API:
draft → approve → publish, each step gated).

**LLM (optional):** `lib/research/llm.ts` calls OpenRouter with
`OPENROUTER_API_KEY` (server-only) and a **free model only**
(default `nvidia/nemotron-3.5-lightning:free`; non-`:free` models are
refused). The LLM only drafts one narrative paragraph from the already
validated findings, and its text is re-validated — a failed validation
discards it. Without a key the memo is template-only and says so
(`memoMode: "template"`). The OpenRouter key stored in Muse's Secure Vault
cannot be exported, so the running app needs a key copied from
https://openrouter.ai/keys into `.env`.

## How Solana is used

Phase 1 reads Solana onchain market data via CoinGecko's Solana network
(`solana` network id, GeckoTerminal pool data). Phase 3 adds **Proof of
Research on Solana devnet** (`lib/proof/`, `/proof` page):

- A published report is canonicalized (key-sorted JSON) and hashed with
  SHA-256. The Memo transaction carries **only**
  `{"protocol":"PoolSignal","version":1,"report_id":...,"hash_algorithm":"SHA-256","report_hash":...}`
  — no report body, no email, no keys, no personal info.
- The user reviews the exact memo payload, then signs with their own
  non-custodial wallet (Phantom / Solflare via Solana Wallet Adapter).
  PoolSignal never sees a seed phrase or private key.
- Verification re-reads the transaction from **devnet RPC** and checks it is
  confirmed, carries a PoolSignal v1 memo, and its hash equals the report's
  hash. A signature from the browser alone is never trusted. Tampering with
  the report after signing makes verification fail.
- Devnet only — no mainnet, no token, no smart contract. `npm run smoke:proof`
  exercises the full loop with a funded devnet test keypair (via
  `SMOKE_KEYPAIR_PATH`); it **passed live on 3 Dec 2026** — Memo tx finalized
  on devnet and verified via RPC (see "Verification (Phase 3)"). Note: the
  devnet RPC faucet (`requestAirdrop`) is closed on the cluster (410 Gone),
  so test SOL must come from https://faucet.solana.com.

## Roadmap (12 days to 15 Dec 2026)

- **Phase 1 — Project Foundation (Day 3, done):** scaffold, Pro adapter,
  analytics engine + tests, API routes, Postgres schema, Command Center +
  Discover pages.
- **Phase 2 — Snapshot engine + Survival cohorts (Day 3, done):** collector
  (discovery + tracked snapshots + trades rotation, dedupe per pool+minute,
  429 backoff), registry with the four distinct timestamps, survival
  classification, cohort aggregation (age buckets, by-DEX, creation cohorts
  with 1/7/30-day checkpoints), `/survival` dashboard, survival/history/job
  APIs, 16 new unit tests.
- **Phase 3 — AI research agent + Solana Memo proof (Day 3, done):** 6-agent
  evidence-grounded research (orchestrator + validator with 7 guardrails +
  optional free OpenRouter LLM, template fallback labelled), draft → approve →
  publish flow with gated publish, canonical SHA-256 report hash, devnet Memo
  proof (prepare/verify APIs + wallet UI), 26 new unit tests.
- **Phase 4 — Polish + submit (in progress, 3 Dec 2026):** lint 0 errors,
  67/67 tests, screenshots from the live app, git push to
  https://github.com/garap756/poolsignal, Vercel deploy, demo video (≤3 min),
  submit on Superteam Earn before 15 Dec 23:59 UTC.

## PoolSignal 2.0 — implementation status

The incremental P0 implementation is tracked in the draft PR:
https://github.com/garap756/poolsignal/pull/1

The feature branch preserves the existing Next.js app and adds:

- Postgres adapters for snapshots, tracked-pool registry, collector heartbeat,
  job history, research reports, and report evidence when `DATABASE_URL` is set.
- Additive migrations `0002_poolsignal_2.sql` and
  `0003_store_adapters.sql`; apply after `0001_phase1.sql`.
- Advisory locking and database-side snapshot deduplication.
- Complete score-input fingerprints, regression tests, and visible Data
  Confidence components.
- Production job-secret enforcement, a 15-minute GitHub Actions collector
  workflow, CI, expanded health checks, and finalized-only devnet proof checks.

This is a draft implementation, not a production rollout. CI and staging
integration tests must pass before merge. No database migration or Vercel
deployment has been run by this branch.

## Remaining work

- Historical local JSONL/JSON import is not automated; export and backfill any
  data that must be retained before switching a deployment to Postgres.
- Auth and user-account lifecycle are not implemented.
- P1 functionality is not yet implemented: advanced survival curves,
  anomaly detection, multi-pool comparison, token migration detection,
  smart alerts, and research publisher UI.
- Production deployment and scheduler activation require staging acceptance,
  database credentials, GitHub Actions variables/secrets, and Vercel
  environment configuration.

## Verification (Phase 1, 3 Dec 2026)

- `npm test` — Vitest analytics tests (see test run in the build report).
- `npm run smoke:coingecko` — live endpoint check; megafilter verified HTTP 200
  with the Analyst key (20 pools, newest created minutes before the call).
- `npm run build` — production build passes.
- `npm run dev` + curl `/api/v1/system/health` and `/api/v1/pools` — live data
  via the Pro API.

## Verification (Phase 2, 3 Dec 2026)

- `npm test` — **40/40 PASS** (24 Phase 1 analytics + 16 survival: status
  classification, four-timestamp distinction, cohort bucketing, checkpoint math).
- `npx tsc --noEmit` — clean. `npm run build` — passes (11 routes, incl.
  `/survival`, `/api/v1/survival`, `/api/v1/pools/[address]/history`,
  `/api/v1/jobs/snapshot`).
- `npm run collect:snapshots` ×2 (live Pro API): run 1 — 20 discovered, 20 newly
  registered, 20 snapshots, 5 `last_trade_at`; run 2 — 0 new, 1 snapshot, 19
  duplicates skipped (same UTC minute), 5 more `last_trade_at`. Registry: 20
  pools tracked, 10 with `last_trade_at`, 22 snapshots total in
  `data/snapshots.jsonl` (incl. 1 from Phase 1).
- `npm run dev` + curl: `/api/v1/survival` live — 0–1d bucket 13 survived /
  6 inactive / 1 insufficient, survival rate 68.42%, median reserve $1,816.81;
  by DEX: pump-fun 14, meteora-damm-v2 3, meteora-dbc 2, pumpswap 1.
  `/api/v1/jobs/snapshot` reports both runs OK. `/survival` page renders.
  `/api/v1/pools/[address]/history` returns the record + per-point status.
- Dedupe verified in the live runs above (19 skipped in run 2).

## Verification (Phase 3, 3 Dec 2026)

- `npm test` — **67/67 PASS** (24 Phase 1 + 16 Phase 2 + 17 validator +
  9 proof-canonical + 1 Memo program-id regression). The validator tests prove rejection of fabricated
  numbers, changed scores, manipulation/safety/audit/prediction claims, and
  findings without period/source — and acceptance of evidence-grounded ones.
- `npx tsc --noEmit` — clean. `npm run build` — passes (19 routes, incl.
  `/research`, `/proof`, `/api/v1/research/generate`, `/api/v1/reports/*`,
  `/api/v1/proofs/prepare`, `/api/v1/proofs/verify`).
- `npm run dev` + curl, live Pro API: `POST /api/v1/research/generate` for
  pool `279Qop…w8YBY` (goob / SOL) — 6 findings, validation **passed**,
  memo template mode (no `OPENROUTER_API_KEY` in env, labelled as such);
  approve → approved, publish → published. Verdict: "High volatility /
  elevated risk indicators", MQS 35.7, Hype Gap 15.0.
- LLM path verified separately via the OpenRouter free model
  (`nvidia/nemotron-3.5-lightning:free`): it returned a clean evidence-only
  paragraph (`finish_reason: stop`). Note: the model is reasoning-heavy —
  with `max_tokens: 500` its thinking consumed the whole budget and content
  came back null, so the adapter uses `max_tokens: 1500`.
- Devnet Memo smoke test (`npm run smoke:proof`) — **PASS, live, 3 Dec 2026
  ~21:30 WIB.** Two bugs found and fixed while running it: (1) the Memo
  program id in code was mistyped (a non-existent address) — corrected to
  `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` (verified to exist on devnet
  via `getAccountInfo`) plus a regression test pinning the exact id; (2) the
  smoke script used `sendAndConfirmTransaction`, whose websocket confirmation
  fails in this sandbox and reports expiry even when the tx lands — replaced
  with `sendRawTransaction` + HTTP `getSignatureStatuses` polling, and the
  script now accepts a funded keypair via `SMOKE_KEYPAIR_PATH` (the RPC
  faucet `requestAirdrop` returns 410 Gone, so devnet SOL was claimed
  manually from https://faucet.solana.com). Result: Memo tx
  `3sBMAY3LhCEAAGuneQyYhYPq1s3H3kPrrtGvG3pBYDAkfhqjPzA7wkzS33Rjum5jPXDrz4mCASy2KLdB3FjgDVY4`
  **finalized** (slot 529054476), `verifyProofTx` returned
  `verified=true, hashMatches=true, protocolMatches=true`, and a tampered
  report was rejected (`verified=false`). A first tx sent during debugging
  (`Uwn7xwtZYFfswn2PJArQLFcLTTbevZFB5uYF3m6BwZHnNdRb53x8JpqFVkahXZZsbFhUbyTsb8LJJ5CzJe5MBdz`)
  also finalized. `npm test` is now **67/67 PASS** (66 + 1 Memo program-id
  regression test).
