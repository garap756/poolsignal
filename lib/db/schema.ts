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
    poolCreatedAt: timestamp("pool_created_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("pools_address_idx").on(t.address), index("pools_created_idx").on(t.poolCreatedAt)],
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
  },
  (t) => [
    index("pool_snapshots_pool_fetched_idx").on(t.poolId, t.fetchedAt),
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
    /** Full score objects (components, inputs, refs) for traceability. */
    scoresJson: jsonb("scores_json").notNull(),
  },
  (t) => [index("signals_pool_calculated_idx").on(t.poolId, t.calculatedAt)],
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
