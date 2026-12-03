// Research report storage adapter.
// DATABASE_URL selects durable PostgreSQL storage; file JSON remains the
// local-development backend. The report_json column preserves the complete
// typed report, including validation findings and the verified proof record.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import { getPgPool } from "../db/client";
import type { EvidenceFact, ResearchReport } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const REPORTS_FILE = path.join(DATA_DIR, "reports.json");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isResearchReport(value: unknown): value is ResearchReport {
  if (!value || typeof value !== "object") return false;
  const report = value as Partial<ResearchReport>;
  return (
    typeof report.id === "string" &&
    typeof report.poolAddress === "string" &&
    typeof report.poolName === "string" &&
    typeof report.createdAt === "string" &&
    Array.isArray(report.findings) &&
    typeof report.memoMarkdown === "string" &&
    (report.status === "draft" || report.status === "approved" || report.status === "published")
  );
}

async function upsertReport(
  client: PoolClient,
  report: ResearchReport,
): Promise<void> {
  await client.query(
    `INSERT INTO reports (
       id, title, status, body_md, report_json, created_at, published_at
     )
     VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       status = EXCLUDED.status,
       body_md = EXCLUDED.body_md,
       report_json = EXCLUDED.report_json,
       published_at = EXCLUDED.published_at`,
    [
      report.id,
      report.poolName.slice(0, 255) || "PoolSignal research",
      report.status,
      report.memoMarkdown,
      JSON.stringify(report),
      report.createdAt,
      report.publishedAt,
    ],
  );
}

export async function loadReports(): Promise<ResearchReport[]> {
  const pg = getPgPool();
  if (pg) {
    const result = await pg.query<{ report_json: unknown }>(
      `SELECT report_json
       FROM reports
       WHERE report_json IS NOT NULL
       ORDER BY created_at DESC`,
    );
    return result.rows
      .map((row) => row.report_json)
      .filter(isResearchReport);
  }

  try {
    const raw = await readFile(REPORTS_FILE, "utf8");
    const parsed = JSON.parse(raw) as ResearchReport[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveReports(reports: ResearchReport[]): Promise<void> {
  const sorted = [...reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pg = getPgPool();
  if (pg) {
    const client = await pg.connect();
    try {
      await client.query("BEGIN");
      for (const report of sorted) await upsertReport(client, report);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(REPORTS_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");
}

export async function getReport(id: string): Promise<ResearchReport | null> {
  const pg = getPgPool();
  if (pg) {
    if (!UUID_RE.test(id)) return null;
    const result = await pg.query<{ report_json: unknown }>(
      "SELECT report_json FROM reports WHERE id = $1::uuid AND report_json IS NOT NULL LIMIT 1",
      [id],
    );
    const report = result.rows[0]?.report_json;
    return isResearchReport(report) ? report : null;
  }

  const reports = await loadReports();
  return reports.find((report) => report.id === id) ?? null;
}

/** Persist a draft and the exact evidence facts that its agents consumed. */
export async function saveReportWithEvidence(
  report: ResearchReport,
  facts: EvidenceFact[],
): Promise<void> {
  const pg = getPgPool();
  if (!pg) {
    await saveReport(report);
    return;
  }

  const client = await pg.connect();
  try {
    await client.query("BEGIN");
    await upsertReport(client, report);
    for (const fact of facts) {
      await client.query(
        `INSERT INTO report_evidence (
           report_id, evidence_id, kind, source, fetched_at, evidence_json
         )
         VALUES ($1::uuid, $2, 'numeric_fact', $3, $4, $5::jsonb)
         ON CONFLICT (report_id, evidence_id) DO UPDATE SET
           source = EXCLUDED.source,
           fetched_at = EXCLUDED.fetched_at,
           evidence_json = EXCLUDED.evidence_json`,
        [
          report.id,
          fact.id,
          fact.source,
          fact.fetchedAt,
          JSON.stringify(fact),
        ],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function saveReport(report: ResearchReport): Promise<void> {
  const pg = getPgPool();
  if (pg) {
    const client = await pg.connect();
    try {
      await upsertReport(client, report);
    } finally {
      client.release();
    }
    return;
  }

  const reports = await loadReports();
  const idx = reports.findIndex((entry) => entry.id === report.id);
  if (idx >= 0) reports[idx] = report;
  else reports.push(report);
  await saveReports(reports);
}
