-- PoolSignal 2.0 — persistent registry and lossless research report payloads.
-- Apply after 0002_poolsignal_2.sql.

BEGIN;

ALTER TABLE pools
  ADD COLUMN IF NOT EXISTS base_token_address VARCHAR(64),
  ADD COLUMN IF NOT EXISTS quote_token_address VARCHAR(64),
  ADD COLUMN IF NOT EXISTS last_snapshot_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_trade_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS latest_reserve_usd NUMERIC(30, 2),
  ADD COLUMN IF NOT EXISTS latest_volume_24h_usd NUMERIC(30, 2),
  ADD COLUMN IF NOT EXISTS latest_txns_24h INTEGER,
  ADD COLUMN IF NOT EXISTS snapshot_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cohort_kind VARCHAR(24) NOT NULL DEFAULT 'prospective',
  ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'insufficient',
  ADD COLUMN IF NOT EXISTS status_reason TEXT,
  ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS pools_status_snapshot_idx
  ON pools (status, last_snapshot_at);

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS report_json JSONB;

COMMIT;
