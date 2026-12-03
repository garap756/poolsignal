// PoolSignal — Drizzle ORM schema (PostgreSQL / Supabase).
// This schema is the SOURCE OF TRUTH. For local dev without Supabase,
// snapshots are stored as local JSON files (lib/store/local-snapshots.ts);
// the Postgres schema below is what the snapshot engine (Phase 2) writes to.
//
// Tables: users, tokens, pools, pool_snapshots, token_snapshots, signals,
// signal_evidence, reports, solana_proofs, api_sync_logs.

import {
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletAddress: varchar("wallet_address", { length: 64 }),
  email: varchar("email", { length: 255 }),
  displayName: varchar("display_name", { length: 120 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const tokens = pgTable(
  "tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Solana mint address (base token). Unique per token. */
    mintAddress: varchar("mint_address", { length: 64 }).notNull().unique(),
    symbol: varchar("symbol", { length: 32 }),
    name: varchar("name", { length: 255 }),
    decimals: integer("decimals"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("tokens_mint_idx").on(t.mintAddress)],
);

export const pools = pgTable(
  "pools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** CoinGecko pool address (onchain). Unique per pool. */
    address: varchar("address", { length: 64 }).notNull().unique(),
    name: varchar("name", { length: 255 }),
    dexId: varchar("dex_id", { length: 64 }),
    network: varchar("network", { length: 32 }).notNull().default("solana"),
    baseTokenId: uuid("base_token_id").references(() => tokens.id),
    quoteTokenId: uuid("quote_token_id").references(() => tokens.id),
    baseTokenAddress: varchar("base_token_address", { length: 64 }),
    quoteTokenAddress: varchar("quote_token_address", { length: 64 }),
    poolCreatedAt: timestamp("pool_created_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
    lastSnapshotAt: timestamp("last_snapshot_at", { withTimezone: true }),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
    lastTradeAt: timestamp("last_trade_at", { withTimezone: true }),
    latestReserveUsd: numeric("latest_reserve_usd", { precision: 30, scale: 2 }),
    latestVolume24hUsd: numeric("latest_volume_24h_usd", { precision: 30, scale: 2 }),
    latestTxns24h: integer("latest_txns_24h"),
    snapshotCount: integer("snapshot_count").notNull().default(0),
    cohortKind: varchar("cohort_kind", { length: 24 }).notNull().default("prospective"),
    status: varchar("status", { length: 16 }).notNull().default("insufficient"),
    statusReason: text("status_reason"),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("pools_address_idx").on(t.address),
    index("pools_created_idx").on(t.poolCreatedAt),
    index("pools_status_snapshot_idx").on(t.status, t.lastSnapshotAt),
  ],
);

export const poolSnapshots = pgTable(
  "pool_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    poolId: uuid("pool_id")
      .notNull()
      .references(() => pools.id),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    /** Source endpoint path, e.g. /onchain/networks/solana/pools/{address} */
    source: text("source").notNull(),
    priceUsd: numeric("price_usd", { precision: 30, scale: 12 }),
    reserveUsd: numeric("reserve_usd", { precision: 30, scale: 2 }),
    volume24hUsd: numeric("volume_24h_usd", { precision: 30, scale: 2 }),
    fdvUsd: numeric("fdv_usd", { precision: 30, scale: 2 }),
    marketCapUsd: numeric("market_cap_usd", { precision: 30, scale: 2 }),
    priceChange24hPct: numeric("price_change_24h_pct", { precision: 12, scale: 4 }),
    txns24hBuys: integer("txns_24h_buys"),
    txns24hSells: integer("txns_24h_sells"),
    /** Raw CoinGecko attributes JSON, kept for auditability. */
    rawJson: jsonb("raw_json"),
    /** Stable address + observation-bucket fingerprint for DB-side dedupe. */
    dedupeKey: varchar("dedupe_key", { length: 96 }),
  },
  (t) => [
    index("pool_snapshots_pool_fetched_idx").on(t.poolId, t.fetchedAt),
    uniqueIndex("pool_snapshots_dedupe_key_uidx").on(t.dedupeKey),
    index("pool_snapshots_fetched_idx").on(t.fetchedAt),
  ],
);

export const tokenSnapshots = pgTable(
  "token_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => tokens.id),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    source: text("source").notNull(),
    priceUsd: numeric("price_usd", { precision: 30, scale: 12 }),
    priceChange24hPct: numeric("price_change_24h_pct", { precision: 12, scale: 4 }),
    rawJson: jsonb("raw_json"),
  },
  (t) => [index("token_snapshots_token_fetched_idx").on(t.tokenId, t.fetchedAt)],
);

export const signals = pgTable(
  "signals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    poolId: uuid("pool_id")
      .notNull()
      .references(() => pools.id),
    /** Formula version that produced the scores, e.g. "1.0.0". */
    formulaVersion: varchar("formula_version", { length: 16 }).notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true }).notNull(),
    lhs: numeric("lhs", { precision: 6, scale: 2 }),
    vqs: numeric("vqs", { precision: 6, scale: 2 }),
    acs: numeric("acs", { precision: 6, scale: 2 }),
    hypeGap: numeric("hype_gap", { precision: 7, scale: 2 }),
    mqs: numeric("mqs", { precision: 6, scale: 2 }),
    dataConfidence: numeric("data_confidence", { precision: 6, scale: 2 }),
    /** Full deterministic score fingerprint and canonical peer-group context. */
    scoreSnapshotId: varchar("score_snapshot_id", { length: 80 }),
    peerGroupId: varchar("peer_group_id", { length: 80 }),
    peerGroupSize: integer("peer_group_size"),
    /** Full score objects (components, inputs, refs) for traceability. */
    scoresJson: jsonb("scores_json").notNull(),
  },
  (t) => [
    index("signals_pool_calculated_idx").on(t.poolId, t.calculatedAt),
    uniqueIndex("signals_score_snapshot_id_uidx").on(t.scoreSnapshotId),
  ],
);

export const signalEvidence = pgTable(
  "signal_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    signalId: uuid("signal_id")
      .notNull()
      .references(() => signals.id),
    /** e.g. "pool_snapshot" | "ohlcv" | "token_price" */
    kind: varchar("kind", { length: 32 }).notNull(),
    /** Source endpoint path + fetchedAt. */
    source: text("source").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    evidenceJson: jsonb("evidence_json").notNull(),
  },
  (t) => [index("signal_evidence_signal_idx").on(t.signalId)],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id),
    title: varchar("title", { length: 255 }).notNull(),
    /** "draft" | "published" */
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    bodyMd: text("body_md"),
    /** Full ResearchReport payload for lossless serverless persistence. */
    reportJson: jsonb("report_json"),
    /** Pool/signal ids the report is grounded in. */
    signalIds: jsonb("signal_ids").$type<string[]>().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [index("reports_status_idx").on(t.status)],
);

export const solanaProofs = pgTable(
  "solana_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id").references(() => reports.id),
    /** "devnet" | "mainnet-beta" */
    network: varchar("network", { length: 16 }).notNull().default("devnet"),
    /** Memo transaction signature. */
    txSignature: varchar("tx_signature", { length: 128 }),
    /** SHA-256 of the report body that was memo'd. */
    contentHash: varchar("content_hash", { length: 64 }).notNull(),
    memoText: text("memo_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("solana_proofs_report_idx").on(t.reportId)],
);

export const apiSyncLogs = pgTable(
  "api_sync_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Source endpoint path (never includes a key). */
    endpoint: text("endpoint").notNull(),
    statusCode: integer("status_code"),
    /** "ok" | "rate_limited" | "error" */
    status: varchar("status", { length: 16 }).notNull(),
    recordsFetched: integer("records_fetched"),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("api_sync_logs_started_idx").on(t.startedAt)],
);

/** Collector execution history. One row per scheduled/manual run. */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobName: varchar("job_name", { length: 80 }).notNull(),
    status: varchar("status", { length: 16 }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    recordsDiscovered: integer("records_discovered"),
    recordsRegistered: integer("records_registered"),
    snapshotsWritten: integer("snapshots_written"),
    snapshotsSkipped: integer("snapshots_skipped"),
    errorsJson: jsonb("errors_json").notNull().default([]),
    metadataJson: jsonb("metadata_json").notNull().default({}),
  },
  (t) => [
    index("job_runs_name_started_idx").on(t.jobName, t.startedAt),
    index("job_runs_status_started_idx").on(t.status, t.startedAt),
  ],
);

/** Last-seen and last-success timestamps for each worker instance. */
export const workerHeartbeats = pgTable("worker_heartbeats", {
  workerId: varchar("worker_id", { length: 120 }).primaryKey(),
  workerType: varchar("worker_type", { length: 64 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }).notNull(),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  metadataJson: jsonb("metadata_json").notNull().default({}),
});

/** Explicit token-pool transitions; disappearance alone is not a migration. */
export const poolMigrations = pgTable(
  "pool_migrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenMintAddress: varchar("token_mint_address", { length: 64 }).notNull(),
    fromPoolAddress: varchar("from_pool_address", { length: 64 }).notNull(),
    toPoolAddress: varchar("to_pool_address", { length: 64 }).notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull(),
    confidence: numeric("confidence", { precision: 5, scale: 4 }),
    status: varchar("status", { length: 16 }).notNull().default("observed"),
    evidenceJson: jsonb("evidence_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("pool_migrations_token_detected_idx").on(t.tokenMintAddress, t.detectedAt),
    index("pool_migrations_from_idx").on(t.fromPoolAddress),
    index("pool_migrations_to_idx").on(t.toPoolAddress),
    uniqueIndex("pool_migrations_transition_uidx").on(
      t.tokenMintAddress,
      t.fromPoolAddress,
      t.toPoolAddress,
      t.detectedAt,
    ),
  ],
);

/** Deduplicated alert events, with lifecycle/acknowledgement metadata. */
export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fingerprint: varchar("fingerprint", { length: 96 }).notNull(),
    poolAddress: varchar("pool_address", { length: 64 }).notNull(),
    alertType: varchar("alert_type", { length: 48 }).notNull(),
    severity: varchar("severity", { length: 16 }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    triggeredAt: timestamp("triggered_at", { withTimezone: true }).notNull(),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }).notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("alerts_fingerprint_uidx").on(t.fingerprint),
    index("alerts_status_triggered_idx").on(t.status, t.triggeredAt),
    index("alerts_pool_triggered_idx").on(t.poolAddress, t.triggeredAt),
  ],
);

/** Immutable evidence facts used to render/verify each research report. */
export const reportEvidence = pgTable(
  "report_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    evidenceId: varchar("evidence_id", { length: 120 }).notNull(),
    kind: varchar("kind", { length: 48 }).notNull(),
    source: text("source").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    evidenceJson: jsonb("evidence_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("report_evidence_report_idx").on(t.reportId),
    uniqueIndex("report_evidence_report_fact_uidx").on(t.reportId, t.evidenceId),
  ],
);

