-- PoolSignal Phase 1 — initial Postgres schema (Supabase).
-- Source of truth: lib/db/schema.ts. Apply with `psql $DATABASE_URL -f drizzle/0001_phase1.sql`
-- or via Drizzle Kit once DATABASE_URL is set. Never commit a real DATABASE_URL.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_address VARCHAR(64),
  email VARCHAR(255),
  display_name VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mint_address VARCHAR(64) NOT NULL UNIQUE,
  symbol VARCHAR(32),
  name VARCHAR(255),
  decimals INTEGER,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tokens_mint_idx ON tokens (mint_address);

CREATE TABLE IF NOT EXISTS pools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  address VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(255),
  dex_id VARCHAR(64),
  network VARCHAR(32) NOT NULL DEFAULT 'solana',
  base_token_id UUID REFERENCES tokens (id),
  quote_token_id UUID REFERENCES tokens (id),
  pool_created_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pools_address_idx ON pools (address);
CREATE INDEX IF NOT EXISTS pools_created_idx ON pools (pool_created_at);

CREATE TABLE IF NOT EXISTS pool_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pool_id UUID NOT NULL REFERENCES pools (id),
  fetched_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  price_usd NUMERIC(30, 12),
  reserve_usd NUMERIC(30, 2),
  volume_24h_usd NUMERIC(30, 2),
  fdv_usd NUMERIC(30, 2),
  market_cap_usd NUMERIC(30, 2),
  price_change_24h_pct NUMERIC(12, 4),
  txns_24h_buys INTEGER,
  txns_24h_sells INTEGER,
  raw_json JSONB
);
CREATE INDEX IF NOT EXISTS pool_snapshots_pool_fetched_idx ON pool_snapshots (pool_id, fetched_at);
CREATE INDEX IF NOT EXISTS pool_snapshots_fetched_idx ON pool_snapshots (fetched_at);

CREATE TABLE IF NOT EXISTS token_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id UUID NOT NULL REFERENCES tokens (id),
  fetched_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  price_usd NUMERIC(30, 12),
  price_change_24h_pct NUMERIC(12, 4),
  raw_json JSONB
);
CREATE INDEX IF NOT EXISTS token_snapshots_token_fetched_idx ON token_snapshots (token_id, fetched_at);

CREATE TABLE IF NOT EXISTS signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pool_id UUID NOT NULL REFERENCES pools (id),
  formula_version VARCHAR(16) NOT NULL,
  calculated_at TIMESTAMPTZ NOT NULL,
  lhs NUMERIC(6, 2),
  vqs NUMERIC(6, 2),
  acs NUMERIC(6, 2),
  hype_gap NUMERIC(7, 2),
  mqs NUMERIC(6, 2),
  data_confidence NUMERIC(6, 2),
  scores_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS signals_pool_calculated_idx ON signals (pool_id, calculated_at);

CREATE TABLE IF NOT EXISTS signal_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id UUID NOT NULL REFERENCES signals (id),
  kind VARCHAR(32) NOT NULL,
  source TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  evidence_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS signal_evidence_signal_idx ON signal_evidence (signal_id);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users (id),
  title VARCHAR(255) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft',
  body_md TEXT,
  signal_ids JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS reports_status_idx ON reports (status);

CREATE TABLE IF NOT EXISTS solana_proofs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID REFERENCES reports (id),
  network VARCHAR(16) NOT NULL DEFAULT 'devnet',
  tx_signature VARCHAR(128),
  content_hash VARCHAR(64) NOT NULL,
  memo_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS solana_proofs_report_idx ON solana_proofs (report_id);

CREATE TABLE IF NOT EXISTS api_sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint TEXT NOT NULL,
  status_code INTEGER,
  status VARCHAR(16) NOT NULL,
  records_fetched INTEGER,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS api_sync_logs_started_idx ON api_sync_logs (started_at);
