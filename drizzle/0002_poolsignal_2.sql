-- PoolSignal 2.0 — persistence, worker observability and intelligence entities.
-- Additive migration. Does not rewrite or delete Phase 1 data.
-- Apply after 0001_phase1.sql with:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f drizzle/0002_poolsignal_2.sql

BEGIN;

ALTER TABLE pool_snapshots
  ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(96);

-- Backfill one canonical key per pool/minute. If older data already has
-- duplicates in one minute, only the first gets a key; remaining legacy
-- rows stay readable while all new inserts are protected by the unique key.
WITH ranked_snapshots AS (
  SELECT
    s.id,
    p.address || ':' ||
      to_char(date_trunc('minute', s.fetched_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI') AS dedupe_key,
    row_number() OVER (
      PARTITION BY p.address, date_trunc('minute', s.fetched_at AT TIME ZONE 'UTC')
      ORDER BY s.fetched_at ASC, s.id ASC
    ) AS row_num
  FROM pool_snapshots s
  JOIN pools p ON p.id = s.pool_id
  WHERE s.dedupe_key IS NULL
)
UPDATE pool_snapshots s
SET dedupe_key = ranked_snapshots.dedupe_key
FROM ranked_snapshots
WHERE s.id = ranked_snapshots.id
  AND ranked_snapshots.row_num = 1;

CREATE UNIQUE INDEX IF NOT EXISTS pool_snapshots_dedupe_key_uidx
  ON pool_snapshots (dedupe_key);

ALTER TABLE signals
  ADD COLUMN IF NOT EXISTS score_snapshot_id VARCHAR(80),
  ADD COLUMN IF NOT EXISTS peer_group_id VARCHAR(80),
  ADD COLUMN IF NOT EXISTS peer_group_size INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS signals_score_snapshot_id_uidx
  ON signals (score_snapshot_id);

CREATE TABLE IF NOT EXISTS job_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name VARCHAR(80) NOT NULL,
  status VARCHAR(16) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER,
  records_discovered INTEGER,
  records_registered INTEGER,
  snapshots_written INTEGER,
  snapshots_skipped INTEGER,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS job_runs_name_started_idx
  ON job_runs (job_name, started_at DESC);
CREATE INDEX IF NOT EXISTS job_runs_status_started_idx
  ON job_runs (status, started_at DESC);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_id VARCHAR(120) PRIMARY KEY,
  worker_type VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL,
  last_heartbeat_at TIMESTAMPTZ NOT NULL,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS pool_migrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_mint_address VARCHAR(64) NOT NULL,
  from_pool_address VARCHAR(64) NOT NULL,
  to_pool_address VARCHAR(64) NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL,
  confidence NUMERIC(5, 4),
  status VARCHAR(16) NOT NULL DEFAULT 'observed',
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pool_migrations_confidence_range
    CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  CONSTRAINT pool_migrations_distinct_pools
    CHECK (from_pool_address <> to_pool_address)
);

CREATE INDEX IF NOT EXISTS pool_migrations_token_detected_idx
  ON pool_migrations (token_mint_address, detected_at DESC);
CREATE INDEX IF NOT EXISTS pool_migrations_from_idx
  ON pool_migrations (from_pool_address);
CREATE INDEX IF NOT EXISTS pool_migrations_to_idx
  ON pool_migrations (to_pool_address);
CREATE UNIQUE INDEX IF NOT EXISTS pool_migrations_transition_uidx
  ON pool_migrations (token_mint_address, from_pool_address, to_pool_address, detected_at);

CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint VARCHAR(96) NOT NULL,
  pool_address VARCHAR(64) NOT NULL,
  alert_type VARCHAR(48) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  triggered_at TIMESTAMPTZ NOT NULL,
  last_triggered_at TIMESTAMPTZ NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS alerts_fingerprint_uidx
  ON alerts (fingerprint);
CREATE INDEX IF NOT EXISTS alerts_status_triggered_idx
  ON alerts (status, triggered_at DESC);
CREATE INDEX IF NOT EXISTS alerts_pool_triggered_idx
  ON alerts (pool_address, triggered_at DESC);

CREATE TABLE IF NOT EXISTS report_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  evidence_id VARCHAR(120) NOT NULL,
  kind VARCHAR(48) NOT NULL,
  source TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  evidence_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS report_evidence_report_idx
  ON report_evidence (report_id);
CREATE UNIQUE INDEX IF NOT EXISTS report_evidence_report_fact_uidx
  ON report_evidence (report_id, evidence_id);

COMMIT;
