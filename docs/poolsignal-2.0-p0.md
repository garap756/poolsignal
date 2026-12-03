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
- Pool detail now renders completeness, source trust, and freshness as
  separate Data Confidence components.
- Added additive Drizzle schema and SQL migration for job history, worker
  heartbeats, score fingerprints, snapshot dedupe keys, report evidence,
  alert events, and token-pool migration records.
- Health now reports collector recency, job-auth readiness, and the current
  local-file persistence limitation. It reports degraded until the database
  adapter is actually wired.

## Important unfinished P0 work

The schema is groundwork, not a completed database migration of application
stores. The existing collector registry, snapshot history, and research report
store still use files under `data/`. Setting `DATABASE_URL` does not change
that behavior. Do not treat this tranche as production-ready persistence.

Still required before P0 can be accepted:

1. Implement and test Drizzle/Postgres adapters for pools, snapshots, registry,
   collector/job runs, reports, and report evidence; retain JSON stores only as
   an explicit local-development adapter.
2. Add transactional collector locking, database-side idempotent upserts using
   `pool_snapshots.dedupe_key`, and heartbeat/job-run updates.
3. Connect monitoring to actual Postgres connectivity and persisted worker
   heartbeats; distinguish configuration from a successful database probe.
4. Make the research evidence bundle and report lifecycle use persisted rows.
5. Restrict proof preparation to published, validation-passed reports and
   tighten on-chain finality checks before marking a proof verified.
6. Run all tests and a staging smoke test with real Postgres, CoinGecko and
   Solana devnet configuration.

## Migration

Apply only after `drizzle/0001_phase1.sql` has been applied:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f drizzle/0002_poolsignal_2.sql
```

The migration is additive and idempotent for its DDL objects. Back up the
database first and inspect the migration on staging before production.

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
