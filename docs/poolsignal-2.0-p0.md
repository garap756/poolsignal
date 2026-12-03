# PoolSignal 2.0 — P0 implementation notes

Branch: `feat/poolsignal-2.0-p0`

This tranche is additive. It preserves the existing Next.js routes and UI, keeps
`main` untouched, and does not perform a production deployment or database
migration.

## Implemented in this tranche

- Canonical peer-group IDs now fingerprint each pool's turnover as well as
  membership and time bucket. A changed turnover therefore changes the peer
  group ID even when the addresses are unchanged.
- `score_snapshot_id` now fingerprints all market fields used for scoring,
  source/source kind, age and freshness inputs, peer-group ID, OHLCV sample
  values and counts, and reserve-change input. Identical complete inputs
  produce a reproducible identifier; changed inputs produce a new identifier.
- Added regression tests for changed peer turnover, changed pool metrics at
  the same `fetchedAt`, and changed OHLCV values with an unchanged point count.
- Snapshot-job authorization now requires `x-job-secret` in production,
  compares it in constant time, and rejects query-string secrets. Local
  development remains open only when no secret is configured.
- Added a 15-minute GitHub Actions collector schedule with non-overlapping
  execution and response validation. It calls the existing collector endpoint;
  it does not run until this workflow is on the default branch.
- Added CI for lint, TypeScript, unit tests, and production build.
- Added a Data Pipeline Monitor page (`/pipeline`, linked in the nav) that
  renders the same status the health endpoint reports — collector state and
  staleness, persistence mode, job-auth readiness, CoinGecko plan — plus the
  exact setup steps to fix a degraded pipeline. The status logic lives in
  `lib/system/pipeline-status.ts`, shared by the health route and the page.
- Added a controlled import/backfill path for local history:
  `npm run import:jsonl` (`scripts/import-jsonl.ts`, `--dry-run` supported)
  replays `data/snapshots.jsonl`, `data/pool-registry.json`,
  `data/reports.json`, and `data/collector-state.json` through the store
  adapters into Postgres. Idempotent by construction (snapshot dedupe key,
  registry earliest-first-seen, report upsert by id; collector state only
  when the target never recorded a run). Refuses to run without DATABASE_URL.
  Dry-run verified against real local history: 25 snapshots, 20 pools,
  1 report, collector state.
- Full research → publish → finalized-proof chain verified on devnet
  (`scripts/proof-e2e-devnet.ts`, `npm run smoke:proof:e2e`): generate →
  approve → publish → prepare → memo tx finalized → API verify true
  (tx 2uqZjSLNH34Cv6npBZ15znRM3KQQ8iuGTAquhp8JdztC2BNdBRE2znyPCBh6dWMLjxivkpWLf5xaFJpcG4XaLEvo,
  slot 529087954, report 61f2da96-5edb-4906-a9d1-356b5f6726d6, 3 Dec 2026).
  The 2.0 prepare gate (unknown/unpublished report → 404/409) is checked
  first in the same script. This run also fixed two validator bugs it
  exposed (see below).
- Fixed two evidence-validator bugs found by the e2e run: (1) the free-text
  number scan treated formula versions as measurements — "v1.1.0" was
  flagged as number 1.1 (v1.0.0 passed only because 1.0 == 1); versions
  are now stripped like timestamps and base58 ids. (2) a fall described
  with the absolute value of a negative fact ("fell 11.8%" vs evidence
  -11.78) was rejected; the scan now matches magnitudes too. Regression
  tests added, including a negative control (a 42% fall against -11.78%
  evidence is still rejected).
- Pool detail now renders completeness, source trust, and freshness as
  separate Data Confidence components.
- Added additive Drizzle schema and SQL migrations for job history, worker
  heartbeats, score fingerprints, snapshot dedupe keys, report evidence,
  alert events, and token-pool migration records.
- Added a lazy PostgreSQL pool, database-backed snapshot/registry/report
  adapters, persisted collector heartbeats and job-run records, and a
  Postgres advisory lock around collector execution. JSON files remain the
  explicit local-development backend when DATABASE_URL is absent.
- Research generation now stores the numeric evidence facts consumed by the
  agents in the same transaction as its report.
- Proof preparation now requires a published, validation-passed report;
  on-chain proof verification requires a finalized devnet transaction.
- Health checks the required database tables/migration marker, collector
  recency, and production job-auth readiness.

## Important unfinished P0 work

The main application stores now switch to Postgres when DATABASE_URL is
configured. Before turning this on for a populated installation, back up the
database and migrate any needed local `data/*.json` / `snapshots.jsonl`
history separately. This tranche does not contain an automatic JSONL import
or backfill tool.

Still required before P0 can be accepted:

1. Run and pass CI (lint, TypeScript, unit tests, production build) against the
   complete feature branch; connector writes are not a substitute for runtime
   execution. — DONE for the current tip: local tsc/lint/101 tests/build all
   green, GitHub `verify` check green, Vercel preview READY (see Phase 5b
   notes in the goal file). Re-verify after every new push.
   CI note (3 Dec 2026): the first `verify` run on this tip failed at the
   Install dependencies step (`npm install --legacy-peer-deps`) although
   the diff vs the previous green tip changes no dependency — the
   lockfile-less install is non-deterministic (the same step also failed
   once in a local sandbox, then succeeded on a clean retry). If install
   flakes again, pinning the exact tree with a package-lock.json is the
   remaining fix, even though this tranche deliberately removed it.
2. ~~Add a controlled import/backfill path for any local JSONL/registry/report
   data that must be retained.~~ DONE — `npm run import:jsonl` (see above);
   dry-run verified, real import still needs DATABASE_URL.
3. Run staging integration tests against a real Postgres/Supabase database,
   including duplicate snapshots, two overlapping collector requests, report
   evidence round-trip, and database outage behavior. — BLOCKER: no
   DATABASE_URL exists yet; creating the database is a user step.
4. Validate the GitHub scheduled workflow with real Vercel variables/secrets
   and confirm the 15-minute cadence stays within CoinGecko quotas. —
   BLOCKER: needs merge to the default branch + GitHub variable
   POOLSIGNAL_BASE_URL + secret POOLSIGNAL_JOB_SECRET + the same secret as
   a Vercel production env var.
5. Add a migration/version marker and operational rollback procedure for
   future schema revisions. — PARTIAL: `pool_migrations` table is checked
   by `checkPgConnection` and the rollback procedure is documented below;
   a per-migration version marker row is not yet written by the migrations.
6. ~~Run a full research-to-publish-to-finalized-proof smoke test on devnet.~~
   DONE — `npm run smoke:proof:e2e` passes (see above).

## Migration

Apply migrations in order: `0001_phase1.sql`, `0002_poolsignal_2.sql`,
then `0003_store_adapters.sql`:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f drizzle/0001_phase1.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f drizzle/0002_poolsignal_2.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f drizzle/0003_store_adapters.sql
```

The migrations are additive and idempotent for their DDL objects. Back up the
database first and inspect them on staging before production.

Use a direct PostgreSQL URL or a session-mode pooler for `DATABASE_URL`.
The collector holds a session-level advisory lock for the full run; a
transaction-mode pooler may not preserve session affinity and must not be used
for that worker connection.

## Scheduled collector setup

After merging this branch to the repository default branch:

1. Add GitHub repository variable `POOLSIGNAL_BASE_URL`, containing the
   deployed HTTPS origin only, without a trailing slash.
2. Add GitHub repository secret `POOLSIGNAL_JOB_SECRET`.
3. Set the same `POOLSIGNAL_JOB_SECRET` as a production environment variable
   in the Vercel deployment.
4. Set the secret to a randomly generated value of at least 32 bytes. Never
   commit or paste it into issues, chat, logs, or URLs.
5. Trigger `PoolSignal snapshot collector` manually once and inspect the
   workflow response and `GET /api/v1/jobs/snapshot`.

The schedule is every 15 minutes to limit external API usage. It uses one
concurrency group to prevent overlapping scheduled/manual workflow runs.
A workflow dispatch is available for controlled manual runs. GitHub scheduled
workflows are activated from the default branch only.

## Acceptance criteria

- [ ] CI passes lint, typecheck, all unit tests, and production build.
- [ ] Score fingerprints change for every changed input and remain stable for
      identical inputs.
- [ ] Detail UI exposes all three Data Confidence components and the aggregate.
- [ ] Production snapshot endpoint rejects requests without the shared header.
- [ ] Scheduled collection completes repeatedly without overlapping runs.
- [ ] Every run, heartbeat, snapshot, score and report is persisted in Postgres.
- [ ] Re-running the same observation cannot duplicate a snapshot.
- [ ] Research reports and evidence remain available across serverless instances.
- [ ] Proof verification checks the report's published/validated state and
      confirms finality on the configured Solana cluster.
- [ ] Health reports database connectivity and worker staleness accurately.

## Deployment and rollback checklist

### Before deployment

- [ ] Review the PR diff and CI result.
- [ ] Back up the Postgres database.
- [ ] Apply `0002_poolsignal_2.sql` to staging first.
- [ ] Configure the production job secret in Vercel and GitHub Actions.
- [ ] Configure `POOLSIGNAL_BASE_URL` as an HTTPS origin.
- [ ] Confirm CoinGecko quota can support the 15-minute schedule.

### Release

- [ ] Merge only after review and green CI.
- [ ] Confirm the scheduled workflow is visible on the default branch.
- [ ] Run one manual collector cycle and inspect logs.
- [ ] Verify health, pool history, report generation, proof verification, and
      survival pages on staging before enabling production traffic.

### Rollback

- [ ] Disable the GitHub scheduled workflow before rolling back application
      code.
- [ ] Revert the feature branch merge or deploy the previous Vercel build.
- [ ] Do not drop the additive 2.0 tables during application rollback.
- [ ] Preserve collector logs and snapshots for diagnosis.
