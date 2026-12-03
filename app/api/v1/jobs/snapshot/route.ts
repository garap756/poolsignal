// POST /api/v1/jobs/snapshot — run one snapshot collection.
// GET  /api/v1/jobs/snapshot — last run status (no secret needed).
//
// The job is how a scheduler (cron, Vercel Cron, or a manual curl) keeps
// the survival cohorts fed: discovery every 2 min, snapshot every 5 min
// in production cadence. Each run costs ~36 CoinGecko calls and stops
// early (partial) on a 429 instead of hammering the API.
//
// Auth: when POOLSIGNAL_JOB_SECRET is set, POST requires the same value
// as the `x-job-secret` header or `?secret=` query param (401 otherwise).
// With no secret configured the route is open — local dev only.

import { connection } from "next/server";
import { fail, ok } from "@/lib/api/response";
import { collectSnapshots, type CollectMode } from "@/lib/survival/collector";
import { loadCollectorState } from "@/lib/survival/registry";

function authorized(req: Request): boolean {
  const secret = process.env.POOLSIGNAL_JOB_SECRET;
  if (!secret) return true; // dev default: open
  const url = new URL(req.url);
  return (
    req.headers.get("x-job-secret") === secret || url.searchParams.get("secret") === secret
  );
}

function parsePositiveInt(value: string | null, fallback: number, max: number): number | null {
  if (value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) return null;
  return n;
}

export async function GET() {
  await connection();
  const state = await loadCollectorState();
  return ok(
    {
      lastRunAt: state.lastRunAt,
      lastRunOk: state.lastRunOk,
      lastRunSummary: state.lastRunSummary,
      runsTotal: state.runsTotal,
      snapshotsTotal: state.snapshotsTotal,
      cadence: {
        discovery: "every 2 minutes (megafilter, newest pools)",
        snapshot: "every 5 minutes (tracked pool details, capped)",
        tradesRotation: "5 pools per run (last_trade_at)",
      },
    },
    "poolsignal:jobs/snapshot",
    "live",
  );
}

export async function POST(req: Request) {
  await connection();
  if (!authorized(req)) {
    return fail(401, "UNAUTHORIZED", "Missing or wrong job secret (x-job-secret header or ?secret=).");
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const modeRaw = typeof body.mode === "string" ? body.mode : "full";
  const mode: CollectMode =
    modeRaw === "discovery" || modeRaw === "snapshot" ? modeRaw : "full";
  const trackedLimit = parsePositiveInt(
    body.trackedLimit !== undefined ? String(body.trackedLimit) : null,
    30,
    100,
  );
  const discoveryLimit = parsePositiveInt(
    body.discoveryLimit !== undefined ? String(body.discoveryLimit) : null,
    20,
    100,
  );
  const tradesPerRun = parsePositiveInt(
    body.tradesPerRun !== undefined ? String(body.tradesPerRun) : null,
    5,
    20,
  );
  if (trackedLimit === null || discoveryLimit === null || tradesPerRun === null) {
    return fail(
      400,
      "BAD_REQUEST",
      "trackedLimit (1-100), discoveryLimit (1-100) and tradesPerRun (1-20) must be integers in range.",
    );
  }
  try {
    const report = await collectSnapshots({ mode, trackedLimit, discoveryLimit, tradesPerRun });
    return ok(report, "poolsignal:jobs/snapshot", "live", report.ok ? 200 : 207);
  } catch (err) {
    return fail(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Snapshot job failed.",
    );
  }
}
