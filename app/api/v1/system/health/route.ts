import { NextResponse, connection } from "next/server";
import { getCoinGeckoConfig } from "@/lib/coingecko/adapter";
import { checkPgConnection } from "@/lib/db/client";
import {
  EMPTY_COLLECTOR_STATE,
  loadCollectorState,
} from "@/lib/survival/registry";

const COLLECTOR_STALE_AFTER_MS = 45 * 60 * 1000;

export async function GET() {
  await connection();
  const config = getCoinGeckoConfig();
  const database = await checkPgConnection();
  const collector =
    !database.configured || database.healthy
      ? await loadCollectorState()
      : { ...EMPTY_COLLECTOR_STATE };
  const now = new Date();
  const lastRunMs = collector.lastRunAt ? Date.parse(collector.lastRunAt) : Number.NaN;
  const lastRunAgeSeconds = Number.isFinite(lastRunMs)
    ? Math.max(0, Math.floor((now.getTime() - lastRunMs) / 1000))
    : null;

  const collectorStatus =
    lastRunAgeSeconds === null
      ? "not_started"
      : !collector.lastRunOk
        ? "last_run_failed"
        : lastRunAgeSeconds * 1000 > COLLECTOR_STALE_AFTER_MS
          ? "stale"
          : "recent_success";

  const jobSecretConfigured = Boolean(process.env.POOLSIGNAL_JOB_SECRET);
  const productionJobAuthReady =
    process.env.NODE_ENV !== "production" || jobSecretConfigured;
  const persistenceReady = database.configured && database.healthy;
  const degraded =
    !persistenceReady ||
    !productionJobAuthReady ||
    collectorStatus !== "recent_success";

  return NextResponse.json({
    success: true,
    data: {
      status: degraded ? "degraded" : "ok",
      service: "poolsignal",
      version: "0.2.0-p0",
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
    },
    error: null,
    meta: {
      provider: "coingecko",
      fetchedAt: now.toISOString(),
      source: "poolsignal/health",
      dataKind: "live",
    },
  });
}
