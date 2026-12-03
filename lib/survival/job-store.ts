import { getPgPool } from "../db/client";

export interface CollectorJobResult {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  partial: boolean;
  mode: string;
  discovered: number;
  newlyRegistered: number;
  snapshotsWritten: number;
  snapshotsSkippedDuplicate: number;
  tradesUpdated: number;
  poolsTracked: number;
  errors: string[];
  dataKind: "live" | "mock";
  source: string;
}

export async function startCollectorJob(
  startedAt: string,
  metadata: Record<string, unknown>,
): Promise<string | null> {
  const pg = getPgPool();
  if (!pg) return null;
  const result = await pg.query<{ id: string }>(
    `INSERT INTO job_runs (job_name, status, started_at, metadata_json)
     VALUES ('snapshot-collector', 'running', $1, $2::jsonb)
     RETURNING id::text AS id`,
    [startedAt, JSON.stringify(metadata)],
  );
  return result.rows[0]?.id ?? null;
}

export async function finishCollectorJob(
  id: string,
  report: CollectorJobResult,
): Promise<void> {
  const pg = getPgPool();
  if (!pg) return;
  const started = new Date(report.startedAt).getTime();
  const finished = new Date(report.finishedAt).getTime();
  const status = report.ok ? "success" : report.partial ? "partial" : "failed";
  await pg.query(
    `UPDATE job_runs
     SET status = $2,
         finished_at = $3,
         duration_ms = $4,
         records_discovered = $5,
         records_registered = $6,
         snapshots_written = $7,
         snapshots_skipped = $8,
         errors_json = $9::jsonb,
         metadata_json = metadata_json || $10::jsonb
     WHERE id = $1`,
    [
      id,
      status,
      report.finishedAt,
      Number.isFinite(finished - started) ? Math.max(0, finished - started) : null,
      report.discovered,
      report.newlyRegistered,
      report.snapshotsWritten,
      report.snapshotsSkippedDuplicate,
      JSON.stringify(report.errors),
      JSON.stringify({
        mode: report.mode,
        tradesUpdated: report.tradesUpdated,
        poolsTracked: report.poolsTracked,
        dataKind: report.dataKind,
        source: report.source,
        ok: report.ok,
        partial: report.partial,
      }),
    ],
  );
}
