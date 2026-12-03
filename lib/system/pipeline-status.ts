// PoolSignal — Data Pipeline status (single source of truth).
// Used by GET /api/v1/system/health and by the /pipeline monitor page so the
// API and the UI can never disagree about collector health.
//
// The status is honest about what it does NOT know: without DATABASE_URL the
// app runs on the local-file fallback and the collector can only have run
// from this machine, so the panel says so instead of pretending otherwise.

import { getCoinGeckoConfig } from "../coingecko/adapter";
import { checkPgConnection } from "../db/client";
import {
  EMPTY_COLLECTOR_STATE,
  loadCollectorState,
  type CollectorState,
} from "../survival/registry";

export const PIPELINE_VERSION = "0.2.0-p0";

/** A collector run counts as stale when no successful run finished within this window. */
export const COLLECTOR_STALE_AFTER_MS = 45 * 60 * 1000;

export type CollectorStatus =
  | "not_started"
  | "last_run_failed"
  | "stale"
  | "recent_success";

export type PersistenceMode =
  | "postgres"
  | "postgres_unavailable"
  | "local_file_fallback";

/** Pure derivation, unit-tested: the same state + clock always yields the same status. */
export function deriveCollectorStatus(
  state: Pick<CollectorState, "lastRunAt" | "lastRunOk">,
  nowMs: number,
): { status: CollectorStatus; lastRunAgeSeconds: number | null } {
  const lastRunMs = state.lastRunAt ? Date.parse(state.lastRunAt) : Number.NaN;
  const lastRunAgeSeconds = Number.isFinite(lastRunMs)
    ? Math.max(0, Math.floor((nowMs - lastRunMs) / 1000))
    : null;
  if (lastRunAgeSeconds === null) return { status: "not_started", lastRunAgeSeconds };
  if (!state.lastRunOk) return { status: "last_run_failed", lastRunAgeSeconds };
  if (lastRunAgeSeconds * 1000 > COLLECTOR_STALE_AFTER_MS) {
    return { status: "stale", lastRunAgeSeconds };
  }
  return { status: "recent_success", lastRunAgeSeconds };
}

export interface PipelineStatus {
  status: "ok" | "degraded";
  service: "poolsignal";
  version: string;
  coingecko: {
    plan: string;
    apiKeyConfigured: boolean;
    baseUrl: string;
  };
  persistence: {
    mode: PersistenceMode;
    databaseConfigured: boolean;
    databaseHealthy: boolean;
    databaseError: string | null;
  };
  collector: {
    status: CollectorStatus;
    lastRunAt: string | null;
    lastRunAgeSeconds: number | null;
    lastRunOk: boolean;
    lastRunSummary: string | null;
    runsTotal: number;
    snapshotsTotal: number;
  };
  jobAuth: {
    secretConfigured: boolean;
    productionReady: boolean;
  };
  uptimeSeconds: number;
  checkedAt: string;
}

export async function getPipelineStatus(): Promise<PipelineStatus> {
  const config = getCoinGeckoConfig();
  const database = await checkPgConnection();
  const collector =
    !database.configured || database.healthy
      ? await loadCollectorState()
      : { ...EMPTY_COLLECTOR_STATE };
  const now = new Date();
  const { status: collectorStatus, lastRunAgeSeconds } = deriveCollectorStatus(
    collector,
    now.getTime(),
  );

  const jobSecretConfigured = Boolean(process.env.POOLSIGNAL_JOB_SECRET);
  const productionJobAuthReady =
    process.env.NODE_ENV !== "production" || jobSecretConfigured;
  const persistenceReady = database.configured && database.healthy;
  const degraded =
    !persistenceReady ||
    !productionJobAuthReady ||
    collectorStatus !== "recent_success";

  return {
    status: degraded ? "degraded" : "ok",
    service: "poolsignal",
    version: PIPELINE_VERSION,
    coingecko: {
      plan: config.plan,
      apiKeyConfigured: config.hasApiKey,
      baseUrl: config.baseUrl,
    },
    persistence: {
      mode: persistenceReady
        ? "postgres"
        : database.configured
          ? "postgres_unavailable"
          : "local_file_fallback",
      databaseConfigured: database.configured,
      databaseHealthy: database.healthy,
      databaseError: database.error,
    },
    collector: {
      status: collectorStatus,
      lastRunAt: collector.lastRunAt,
      lastRunAgeSeconds,
      lastRunOk: collector.lastRunOk,
      lastRunSummary: collector.lastRunSummary,
      runsTotal: collector.runsTotal,
      snapshotsTotal: collector.snapshotsTotal,
    },
    jobAuth: {
      secretConfigured: jobSecretConfigured,
      productionReady: productionJobAuthReady,
    },
    uptimeSeconds: Math.round(process.uptime()),
    checkedAt: now.toISOString(),
  };
}
