// Local snapshot store — dev-only stand-in for Postgres.
// Phase 1 runs without Supabase: pool snapshots fetched by the API routes
// are appended to data/snapshots.jsonl (one JSON object per line, with
// source + fetchedAt). The Postgres schema (lib/db/schema.ts) remains the
// source of truth; Phase 2 replaces this file with real Drizzle writes.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const SNAPSHOT_FILE = path.join(DATA_DIR, "snapshots.jsonl");

export interface LocalSnapshot {
  kind: "pool_snapshot" | "token_snapshot" | "sync_log";
  address: string;
  fetchedAt: string;
  source: string;
  payload: unknown;
}

export async function appendSnapshot(snapshot: LocalSnapshot): Promise<void> {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await appendFile(SNAPSHOT_FILE, JSON.stringify(snapshot) + "\n", "utf8");
  } catch {
    // Local store is best-effort; never fail a request because of it.
  }
}

export async function readSnapshots(limit = 100): Promise<LocalSnapshot[]> {
  const all = await readAllSnapshots();
  return all.slice(-limit).reverse();
}

/** Read every snapshot in the file (oldest first). Capped for dev scale. */
export async function readAllSnapshots(maxLines = 5000): Promise<LocalSnapshot[]> {
  try {
    const raw = await readFile(SNAPSHOT_FILE, "utf8");
    const lines = raw.trim().split("\n").filter(Boolean).slice(-maxLines);
    const out: LocalSnapshot[] = [];
    for (const l of lines) {
      try {
        out.push(JSON.parse(l) as LocalSnapshot);
      } catch {
        // Skip a corrupt line; one bad line must not lose the whole history.
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Total number of snapshot lines in the file (0 when the file is absent). */
export async function snapshotCount(): Promise<number> {
  try {
    const raw = await readFile(SNAPSHOT_FILE, "utf8");
    return raw.trim() ? raw.trim().split("\n").filter(Boolean).length : 0;
  } catch {
    return 0;
  }
}

/**
 * Deduplication check: true when a snapshot for this pool already exists
 * in the same UTC minute as `observedAt`. The collector skips the write
 * in that case, so re-running a collection never duplicates a snapshot.
 */
export async function hasSnapshotInMinute(
  address: string,
  observedAt: string,
): Promise<boolean> {
  const minute = observedAt.slice(0, 16); // "2026-12-03T20:41"
  const all = await readAllSnapshots();
  return all.some(
    (s) =>
      s.kind === "pool_snapshot" &&
      s.address === address &&
      s.fetchedAt.slice(0, 16) === minute,
  );
}

/** Snapshots for one pool, newest first. */
export async function readSnapshotsByAddress(
  address: string,
  limit = 100,
): Promise<LocalSnapshot[]> {
  const all = await readAllSnapshots();
  return all
    .filter((s) => s.kind === "pool_snapshot" && s.address === address)
    .slice(-limit)
    .reverse();
}
