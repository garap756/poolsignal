// PoolSignal — research report store (Phase 3, local JSON).
// Dev-only stand-in for the Postgres reports table (lib/db/schema.ts):
// data/reports.json holds one ResearchReport per entry. data/ is
// gitignored; nothing here ever leaves the machine except through the
// API routes.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ResearchReport } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const REPORTS_FILE = path.join(DATA_DIR, "reports.json");

export async function loadReports(): Promise<ResearchReport[]> {
  try {
    const raw = await readFile(REPORTS_FILE, "utf8");
    const parsed = JSON.parse(raw) as ResearchReport[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveReports(reports: ResearchReport[]): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const sorted = [...reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  await writeFile(REPORTS_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");
}

export async function getReport(id: string): Promise<ResearchReport | null> {
  const reports = await loadReports();
  return reports.find((r) => r.id === id) ?? null;
}

export async function saveReport(report: ResearchReport): Promise<void> {
  const reports = await loadReports();
  const idx = reports.findIndex((r) => r.id === report.id);
  if (idx >= 0) reports[idx] = report;
  else reports.push(report);
  await saveReports(reports);
}
