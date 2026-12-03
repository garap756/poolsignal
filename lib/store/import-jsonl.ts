// PoolSignal — one-way import of local JSON/JSONL history into Postgres.
//
// Controlled backfill for the 2.0 migration: local development kept history
// in data/*.json + data/snapshots.jsonl. When DATABASE_URL is configured the
// store adapters already write to Postgres, so this script replays the local
// files through the SAME adapters (appendSnapshot / saveRegistry /
// saveReports / saveCollectorState). Idempotency comes from the adapters, not
// from this script:
//   - snapshots: ON CONFLICT (dedupe_key) DO NOTHING — re-running imports 0.
//   - registry: upsert keeps the earliest first_seen_at per pool.
//   - reports: upsert by id — re-running overwrites with identical content.
//   - collector state: imported ONLY when the target state is empty, so a
//     live heartbeat is never regressed by a stale local file.
//
// The script never deletes local files and never writes without DATABASE_URL.
// Use --dry-run first: it parses and counts everything without touching the
// database.

import { readFile } from "node:fs/promises";
import type { LocalSnapshot } from "./local-snapshots";
import type { CollectorState } from "../survival/registry";
import type { PoolRecord } from "../survival/types";
import type { ResearchReport } from "../research/types";

export interface ImportCounts {
  read: number;
  imported: number;
  duplicates: number;
  invalid: number;
}

export interface ImportSummary {
  snapshots: ImportCounts;
  registry: ImportCounts & { pools: number };
  reports: ImportCounts;
  state: "imported" | "skipped-target-not-empty" | "skipped-no-local-state" | "missing-file";
  errors: string[];
}

export type SnapshotWriter = (snapshot: LocalSnapshot) => Promise<boolean>;
export type RegistryWriter = (registry: Record<string, PoolRecord>) => Promise<void>;
export type ReportsWriter = (reports: ResearchReport[]) => Promise<void>;

export interface ImportTarget {
  appendSnapshot: SnapshotWriter;
  saveRegistry: RegistryWriter;
  loadReports: () => Promise<ResearchReport[]>;
  saveReports: ReportsWriter;
  loadCollectorState: () => Promise<CollectorState>;
  saveCollectorState: (state: CollectorState) => Promise<void>;
}

export interface ImportOptions {
  dataDir: string;
  dryRun?: boolean;
  limit?: number;
}

function emptyCounts(): ImportCounts {
  return { read: 0, imported: 0, duplicates: 0, invalid: 0 };
}

/** Validate one JSONL line. Returns the snapshot or the reason it is skipped. */
export function parseSnapshotLine(
  line: string,
): { ok: true; snapshot: LocalSnapshot } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { ok: false, reason: "not valid JSON" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, reason: "line is not an object" };
  }
  const v = parsed as Partial<LocalSnapshot>;
  if (v.kind !== "pool_snapshot") {
    return { ok: false, reason: `unsupported kind "${String(v.kind ?? "")}"` };
  }
  if (typeof v.address !== "string" || v.address.length === 0) {
    return { ok: false, reason: "missing address" };
  }
  if (typeof v.fetchedAt !== "string" || Number.isNaN(Date.parse(v.fetchedAt))) {
    return { ok: false, reason: "missing or unparseable fetchedAt" };
  }
  if (!v.payload || typeof v.payload !== "object") {
    return { ok: false, reason: "missing payload object" };
  }
  return { ok: true, snapshot: v as LocalSnapshot };
}

function isPoolRecord(value: unknown): value is PoolRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<PoolRecord>;
  return (
    typeof r.address === "string" &&
    r.address.length > 0 &&
    typeof r.firstSeenAt === "string" &&
    !Number.isNaN(Date.parse(r.firstSeenAt))
  );
}

function isResearchReport(value: unknown): value is ResearchReport {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<ResearchReport>;
  return (
    typeof r.id === "string" &&
    typeof r.poolAddress === "string" &&
    typeof r.poolName === "string" &&
    typeof r.createdAt === "string" &&
    Array.isArray(r.findings) &&
    typeof r.memoMarkdown === "string" &&
    (r.status === "draft" || r.status === "approved" || r.status === "published")
  );
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

export async function importLocalData(
  target: ImportTarget,
  options: ImportOptions,
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    snapshots: emptyCounts(),
    registry: { ...emptyCounts(), pools: 0 },
    reports: emptyCounts(),
    state: "missing-file",
    errors: [],
  };
  const { dataDir, dryRun = false, limit } = options;

  // 1. Snapshots (JSONL, one object per line).
  const snapshotsText = await readTextIfExists(`${dataDir}/snapshots.jsonl`);
  if (snapshotsText !== null) {
    const lines = snapshotsText.split("\n").filter((l) => l.trim().length > 0);
    for (const line of limit !== undefined ? lines.slice(0, limit) : lines) {
      summary.snapshots.read += 1;
      const parsed = parseSnapshotLine(line);
      if (!parsed.ok) {
        summary.snapshots.invalid += 1;
        summary.errors.push(`snapshots.jsonl line ${summary.snapshots.read}: ${parsed.reason}`);
        continue;
      }
      if (dryRun) {
        summary.snapshots.imported += 1;
        continue;
      }
      const inserted = await target.appendSnapshot(parsed.snapshot);
      if (inserted) summary.snapshots.imported += 1;
      else summary.snapshots.duplicates += 1;
    }
  }

  // 2. Registry (one object keyed by pool address).
  const registryText = await readTextIfExists(`${dataDir}/pool-registry.json`);
  if (registryText !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(registryText);
    } catch {
      summary.errors.push("pool-registry.json: not valid JSON");
      parsed = null;
    }
    if (parsed && typeof parsed === "object") {
      const records: Record<string, PoolRecord> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        summary.registry.read += 1;
        if (!isPoolRecord(value) || value.address !== key) {
          summary.registry.invalid += 1;
          summary.errors.push(`pool-registry.json entry "${key}": invalid record`);
          continue;
        }
        records[key] = value;
      }
      summary.registry.pools = Object.keys(records).length;
      if (!dryRun && summary.registry.pools > 0) {
        await target.saveRegistry(records);
        summary.registry.imported = summary.registry.pools;
      } else if (dryRun) {
        summary.registry.imported = summary.registry.pools;
      }
    }
  }

  // 3. Research reports (array, merged by id with what the target already has).
  const reportsText = await readTextIfExists(`${dataDir}/reports.json`);
  if (reportsText !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(reportsText);
    } catch {
      summary.errors.push("reports.json: not valid JSON");
      parsed = null;
    }
    if (Array.isArray(parsed)) {
      const valid: ResearchReport[] = [];
      for (const entry of parsed) {
        summary.reports.read += 1;
        if (!isResearchReport(entry)) {
          summary.reports.invalid += 1;
          summary.errors.push("reports.json entry: invalid report");
          continue;
        }
        valid.push(entry);
      }
      if (valid.length > 0) {
        if (dryRun) {
          summary.reports.imported = valid.length;
        } else {
          const existing = await target.loadReports();
          const seen = new Set(existing.map((r) => r.id));
          const fresh = valid.filter((r) => !seen.has(r.id));
          if (fresh.length > 0) {
            await target.saveReports([...existing, ...fresh]);
            summary.reports.imported = fresh.length;
          }
          summary.reports.duplicates = valid.length - fresh.length;
        }
      }
    } else if (parsed !== null) {
      summary.errors.push("reports.json: expected a JSON array");
    }
  }

  // 4. Collector state — only when the target has never recorded a run.
  const stateText = await readTextIfExists(`${dataDir}/collector-state.json`);
  if (stateText !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stateText);
    } catch {
      summary.errors.push("collector-state.json: not valid JSON");
      parsed = null;
    }
    if (parsed && typeof parsed === "object") {
      const state = parsed as Partial<CollectorState>;
      if (dryRun) {
        summary.state = "imported";
      } else {
        const targetState = await target.loadCollectorState();
        const targetEmpty = targetState.runsTotal === 0 && targetState.lastRunAt === null;
        if (!targetEmpty) {
          summary.state = "skipped-target-not-empty";
        } else {
          await target.saveCollectorState({
            lastRunAt:
              typeof state.lastRunAt === "string" ? state.lastRunAt : null,
            lastRunOk: state.lastRunOk === true,
            lastRunSummary:
              typeof state.lastRunSummary === "string" ? state.lastRunSummary : null,
            tradeCursor: typeof state.tradeCursor === "number" ? state.tradeCursor : 0,
            runsTotal: typeof state.runsTotal === "number" ? state.runsTotal : 0,
            snapshotsTotal:
              typeof state.snapshotsTotal === "number" ? state.snapshotsTotal : 0,
          });
          summary.state = "imported";
        }
      }
    }
  }

  return summary;
}
