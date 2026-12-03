// PoolSignal — import local JSON/JSONL history into Postgres.
// Usage:
//   npm run import:jsonl                 # import data/ into Postgres
//   npm run import:jsonl -- --dry-run    # parse + count only, no writes
//   npm run import:jsonl -- --data-dir=./backup-data --limit=100
// Requires DATABASE_URL (the store adapters select Postgres only then).
// Re-running is safe: snapshots dedupe by key, registry keeps the earliest
// first_seen_at, reports upsert by id, collector state is only imported
// when the target has never recorded a run. Exit 0 on success, 1 on error.

import { readFileSync } from "node:fs";
import path from "node:path";

try {
  for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
} catch {
  // No .env in this checkout (e.g. a fresh worktree) — environment variables
  // from the shell still apply; DATABASE_URL is required below anyway.
}

import { getPgPool } from "../lib/db/client";
import { appendSnapshot } from "../lib/store/local-snapshots";
import { importLocalData } from "../lib/store/import-jsonl";
import {
  loadCollectorState,
  saveCollectorState,
  saveRegistry,
} from "../lib/survival/registry";
import { loadReports, saveReports } from "../lib/research/store";

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main(): Promise<void> {
  const dataDir = path.resolve(process.cwd(), arg("data-dir") ?? "data");
  const dryRun = hasFlag("dry-run");
  const limit = arg("limit") ? Number(arg("limit")) : undefined;

  if (!dryRun && !process.env.DATABASE_URL) {
    console.error(
      "DATABASE_URL is not set. This import targets Postgres; without it the store adapters would just rewrite the same local files. Set DATABASE_URL, apply drizzle/0001_phase1.sql, 0002_poolsignal_2.sql, then 0003_store_adapters.sql, and run again. (Use --dry-run to validate the files without a database.)",
    );
    process.exit(1);
  }
  if (!dryRun && !getPgPool()) {
    console.error("Postgres pool could not be created from DATABASE_URL.");
    process.exit(1);
  }

  console.log("PoolSignal — import local history into Postgres");
  console.log(`Data dir: ${dataDir}${dryRun ? " (dry run — no writes)" : ""}\n`);

  const summary = await importLocalData(
    {
      appendSnapshot,
      saveRegistry,
      loadReports,
      saveReports,
      loadCollectorState,
      saveCollectorState,
    },
    { dataDir, dryRun, limit },
  );
  // Note: saveRegistry upserts per pool (ON CONFLICT DO UPDATE) and never
  // deletes pools the target already tracks, so importing local records
  // merges instead of replacing.

  console.log(`Snapshots: ${summary.snapshots.imported} imported, ${summary.snapshots.duplicates} duplicates, ${summary.snapshots.invalid} invalid (read ${summary.snapshots.read})`);
  console.log(`Registry:  ${summary.registry.imported} pools imported (${summary.registry.pools} valid, ${summary.registry.invalid} invalid, read ${summary.registry.read})`);
  console.log(`Reports:   ${summary.reports.imported} imported, ${summary.reports.duplicates} duplicates, ${summary.reports.invalid} invalid (read ${summary.reports.read})`);
  console.log(`Collector state: ${summary.state}`);
  if (summary.errors.length > 0) {
    console.log("Warnings:");
    for (const e of summary.errors.slice(0, 20)) console.log(`  - ${e}`);
    if (summary.errors.length > 20) console.log(`  ... and ${summary.errors.length - 20} more`);
  }
  if (summary.errors.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Import crashed:", err);
  process.exit(1);
});
