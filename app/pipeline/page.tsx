import { connection } from "next/server";
import Link from "next/link";
import {
  COLLECTOR_STALE_AFTER_MS,
  getPipelineStatus,
  type CollectorStatus,
  type PipelineStatus,
} from "@/lib/system/pipeline-status";

export const instant = false; // live status — must run at request time

const COLLECTOR_LABEL: Record<CollectorStatus, string> = {
  not_started: "Not started",
  last_run_failed: "Last run failed",
  stale: "Stale",
  recent_success: "Healthy",
};

const COLLECTOR_BLURB: Record<CollectorStatus, string> = {
  not_started:
    "The snapshot collector has never completed a run against this store. Survival has no observations yet — this is an empty state, not an error in the data.",
  last_run_failed:
    "The most recent collector run did not finish successfully. Check the run summary below and the GitHub Actions logs before the next scheduled run.",
  stale:
    "No successful collector run in the last 45 minutes. Either the schedule is not active yet (it only runs from the default branch, after configuration) or the last runs failed.",
  recent_success:
    "The collector finished a run successfully within the last 45 minutes. Snapshots are flowing.",
};

function fmtAge(seconds: number | null): string {
  if (seconds === null) return "n/a";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

function tone(status: PipelineStatus["status"] | CollectorStatus): string {
  if (status === "ok" || status === "recent_success") return "text-positive";
  if (status === "stale" || status === "last_run_failed") return "text-risk";
  return "text-warning";
}

export default async function PipelineMonitor() {
  await connection();
  let data: PipelineStatus;
  let error: string | null = null;
  try {
    data = await getPipelineStatus();
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load pipeline status.";
    return (
      <div className="rounded border border-risk/40 bg-risk/10 p-6">
        <h1 className="text-xl font-bold text-risk">Pipeline status unavailable</h1>
        <p className="mt-2 text-sm text-muted">
          The status check itself failed ({error}). This is an error state, not empty
          data — retry in a minute.
        </p>
      </div>
    );
  }

  const staleMinutes = Math.round(COLLECTOR_STALE_AFTER_MS / 60000);
  const fixes: string[] = [];
  if (data.persistence.mode === "local_file_fallback") {
    fixes.push(
      "Set DATABASE_URL (Postgres, session-mode pooler) on Vercel and apply drizzle/0001_phase1.sql, 0002_poolsignal_2.sql, then 0003_store_adapters.sql — until then snapshots live only in local JSON files and do not survive serverless restarts.",
    );
  }
  if (data.persistence.mode === "postgres_unavailable") {
    fixes.push(
      `The database is configured but unhealthy: ${data.persistence.databaseError ?? "unknown error"}. Check DATABASE_URL and that migrations 0001–0003 are applied.`,
    );
  }
  if (!data.jobAuth.productionReady) {
    fixes.push(
      "Set POOLSIGNAL_JOB_SECRET (random, at least 32 bytes) as a production env var on Vercel and as a GitHub repository secret of the same value — without it the snapshot endpoint rejects production runs.",
    );
  }
  if (data.collector.status === "not_started" || data.collector.status === "stale") {
    fixes.push(
      "Activate the schedule: merge this branch to the default branch, set the GitHub repository variable POOLSIGNAL_BASE_URL to the deployed HTTPS origin, then trigger the “PoolSignal snapshot collector” workflow once manually and watch GET /api/v1/jobs/snapshot.",
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Data Pipeline Monitor</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Is the collector running, is the store reachable, and is the last
            snapshot fresh? One page, one source of truth — the same status the
            health endpoint reports.
          </p>
        </div>
        <div className="rounded border border-white/10 bg-surface px-3 py-2 font-mono text-sm">
          <span className={tone(data.status)}>● {data.status.toUpperCase()}</span>
          <span className="ml-2 text-muted">checked {data.checkedAt}</span>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collector" value={COLLECTOR_LABEL[data.collector.status]} tone={tone(data.collector.status)} />
        <Stat label="Last run" value={data.collector.lastRunAt ? fmtAge(data.collector.lastRunAgeSeconds) + " ago" : "never"} />
        <Stat label="Collector runs" value={String(data.collector.runsTotal)} />
        <Stat label="Snapshots stored" value={String(data.collector.snapshotsTotal)} />
      </section>

      <section className="rounded border border-white/10 bg-surface p-4">
        <h2 className="font-semibold">Snapshot collector</h2>
        <p className="mt-1 text-sm text-muted">{COLLECTOR_BLURB[data.collector.status]}</p>
        <dl className="mt-3 space-y-1 font-mono text-sm">
          <Row k="Last run at" v={data.collector.lastRunAt ?? "—"} />
          <Row k="Last run age" v={fmtAge(data.collector.lastRunAgeSeconds)} />
          <Row k="Last run OK" v={String(data.collector.lastRunOk)} />
          <Row k="Last run summary" v={data.collector.lastRunSummary ?? "—"} />
          <Row k="Stale after" v={`${staleMinutes} min without a successful run`} />
          <Row k="Cadence" v="Every 15 min via GitHub Actions (default branch only) · 20 newest pools + up to 30 tracked details + 5 trades per run" />
        </dl>
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        <div className="rounded border border-white/10 bg-surface p-4">
          <h2 className="font-semibold">Persistence</h2>
          <dl className="mt-3 space-y-1 font-mono text-sm">
            <Row k="Mode" v={data.persistence.mode} />
            <Row k="Database configured" v={String(data.persistence.databaseConfigured)} />
            <Row k="Database healthy" v={String(data.persistence.databaseHealthy)} />
            <Row k="Error" v={data.persistence.databaseError ?? "—"} />
          </dl>
          <p className="mt-3 text-sm text-muted">
            Postgres is the durable store. In local-file fallback mode, snapshots are
            written to <span className="font-mono">data/</span> on one machine only and
            are lost on serverless restarts — that is why live Survival is empty until
            DATABASE_URL is set.
          </p>
        </div>
        <div className="rounded border border-white/10 bg-surface p-4">
          <h2 className="font-semibold">Job auth &amp; CoinGecko</h2>
          <dl className="mt-3 space-y-1 font-mono text-sm">
            <Row k="Job secret configured" v={String(data.jobAuth.secretConfigured)} />
            <Row k="Production job auth ready" v={String(data.jobAuth.productionReady)} />
            <Row k="CoinGecko plan" v={data.coingecko.plan} />
            <Row k="API key configured" v={String(data.coingecko.apiKeyConfigured)} />
            <Row k="Base URL" v={data.coingecko.baseUrl} />
          </dl>
          <p className="mt-3 text-sm text-muted">
            The snapshot endpoint requires the <span className="font-mono">x-job-secret</span> header
            in production (constant-time compare, query-string secrets rejected). No secret
            value is ever shown here.
          </p>
        </div>
      </section>

      {fixes.length > 0 ? (
        <section className="rounded border border-warning/40 bg-warning/10 p-4">
          <h2 className="font-semibold text-warning">What to fix, in order</h2>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
            {fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ol>
        </section>
      ) : (
        <section className="rounded border border-positive/40 bg-positive/10 p-4 text-sm">
          Pipeline is healthy: Postgres reachable, job auth ready, and the collector
          ran successfully within the last {staleMinutes} minutes.
        </section>
      )}

      <section className="flex flex-wrap gap-4 text-sm">
        <Link href="/api/v1/system/health" className="text-primary hover:underline">
          Raw health JSON →
        </Link>
        <Link href="/api/v1/jobs/snapshot" className="text-primary hover:underline">
          Job status JSON →
        </Link>
        <Link href="/survival" className="text-primary hover:underline">
          Survival →
        </Link>
      </section>
    </div>
  );
}

function Stat({ label, value, tone: toneClass }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded border border-white/10 bg-surface p-4">
      <div className={`font-mono text-xl font-bold ${toneClass ?? "text-text"}`}>{value}</div>
      <div className="mt-1 text-xs uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right text-text">{v}</dd>
    </div>
  );
}
