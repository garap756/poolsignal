import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  importLocalData,
  parseSnapshotLine,
  type ImportTarget,
} from "../import-jsonl";
import type { LocalSnapshot } from "../local-snapshots";
import type { CollectorState } from "../../survival/registry";
import type { PoolRecord } from "../../survival/types";
import type { ResearchReport } from "../../research/types";

function snapshot(
  address: string,
  fetchedAt: string,
): LocalSnapshot {
  return {
    kind: "pool_snapshot",
    address,
    fetchedAt,
    source: "test",
    payload: { pool: { name: "TEST / SOL" } },
  };
}

function report(id: string): ResearchReport {
  return {
    id,
    poolAddress: "addr1",
    poolName: "TEST / SOL",
    createdAt: "2026-12-03T10:00:00.000Z",
    focus: "TEST / SOL",
    findings: [],
    memoMarkdown: "# test",
    memoMode: "template",
    validationPassed: true,
    formulaVersion: "1.1.0",
    status: "draft",
    updatedAt: "2026-12-03T10:00:00.000Z",
    publishedAt: null,
    validation: { passed: true, checkedAt: "2026-12-03T10:00:00.000Z", violations: [] },
    llm: null,
    shareCard: null,
    proof: null,
  };
}

function record(address: string): PoolRecord {
  return {
    address,
    name: "TEST / SOL",
    dexId: "pump-fun",
    baseTokenId: "base1",
    quoteTokenId: "quote1",
    createdOn: "2026-12-03T09:00:00.000Z",
    firstSeenAt: "2026-12-03T09:05:00.000Z",
    lastSnapshotAt: null,
    lastActiveAt: null,
    lastTradeAt: null,
    latestReserveUsd: 1500,
    latestVolume24hUsd: 100,
    latestTxns24h: 5,
    snapshotCount: 1,
    cohortKind: "prospective",
    status: "survived",
    statusReason: null,
    statusUpdatedAt: null,
  } as PoolRecord;
}

async function withDataDir(
  files: Record<string, string>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "poolsignal-import-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(dir, name), content, "utf8");
    }
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fakeTarget(overrides: Partial<ImportTarget> = {}): {
  target: ImportTarget;
  written: LocalSnapshot[];
  savedRegistry: Record<string, PoolRecord> | null;
  savedReports: ResearchReport[] | null;
  savedState: CollectorState | null;
} {
  const written: LocalSnapshot[] = [];
  let savedRegistry: Record<string, PoolRecord> | null = null;
  let savedReports: ResearchReport[] | null = null;
  let savedState: CollectorState | null = null;
  const target: ImportTarget = {
    appendSnapshot: async (s) => {
      written.push(s);
      return true;
    },
    saveRegistry: async (r) => {
      savedRegistry = r;
    },
    loadReports: async () => [],
    saveReports: async (r) => {
      savedReports = r;
    },
    loadCollectorState: async () => ({
      lastRunAt: null,
      lastRunOk: false,
      lastRunSummary: null,
      tradeCursor: 0,
      runsTotal: 0,
      snapshotsTotal: 0,
    }),
    saveCollectorState: async (s) => {
      savedState = s;
    },
    ...overrides,
  };
  return {
    target,
    written,
    get savedRegistry() {
      return savedRegistry;
    },
    get savedReports() {
      return savedReports;
    },
    get savedState() {
      return savedState;
    },
  };
}

describe("parseSnapshotLine", () => {
  it("accepts a valid pool snapshot line", () => {
    const parsed = parseSnapshotLine(JSON.stringify(snapshot("a1", "2026-12-03T10:00:00.000Z")));
    expect(parsed.ok).toBe(true);
  });

  it("rejects invalid JSON, wrong kind, missing address/fetchedAt/payload", () => {
    expect(parseSnapshotLine("{nope").ok).toBe(false);
    expect(parseSnapshotLine(JSON.stringify({ ...snapshot("a1", "2026-12-03T10:00:00.000Z"), kind: "token_snapshot" })).ok).toBe(false);
    expect(parseSnapshotLine(JSON.stringify({ ...snapshot("a1", "2026-12-03T10:00:00.000Z"), address: "" })).ok).toBe(false);
    expect(parseSnapshotLine(JSON.stringify({ ...snapshot("a1", "2026-12-03T10:00:00.000Z"), fetchedAt: "soon" })).ok).toBe(false);
    expect(parseSnapshotLine(JSON.stringify({ ...snapshot("a1", "2026-12-03T10:00:00.000Z"), payload: null })).ok).toBe(false);
  });
});

describe("importLocalData", () => {
  it("imports valid snapshots, counts duplicates + invalid lines", async () => {
    await withDataDir(
      {
        "snapshots.jsonl": [
          JSON.stringify(snapshot("a1", "2026-12-03T10:00:00.000Z")),
          JSON.stringify(snapshot("a2", "2026-12-03T10:01:00.000Z")),
          "{broken json",
          JSON.stringify({ kind: "token_snapshot", address: "a3", fetchedAt: "2026-12-03T10:02:00.000Z", payload: {} }),
        ].join("\n"),
      },
      async (dir) => {
        const calls: LocalSnapshot[] = [];
        const { target } = fakeTarget({
          appendSnapshot: async (s) => {
            calls.push(s);
            return s.address === "a1";
          },
        });
        const summary = await importLocalData(target, { dataDir: dir });
        expect(summary.snapshots).toEqual({ read: 4, imported: 1, duplicates: 1, invalid: 2 });
        expect(calls.map((c) => c.address)).toEqual(["a1", "a2"]);
        expect(summary.errors).toHaveLength(2);
      },
    );
  });

  it("dry-run parses and counts but writes nothing", async () => {
    await withDataDir(
      {
        "snapshots.jsonl": JSON.stringify(snapshot("a1", "2026-12-03T10:00:00.000Z")),
        "pool-registry.json": JSON.stringify({ a1: record("a1") }),
      },
      async (dir) => {
        const f = fakeTarget();
        const summary = await importLocalData(f.target, { dataDir: dir, dryRun: true });
        expect(summary.snapshots.imported).toBe(1);
        expect(summary.registry.imported).toBe(1);
        expect(f.written).toHaveLength(0);
        expect(f.savedRegistry).toBeNull();
      },
    );
  });

  it("imports registry + reports (merge by id) + state when target is empty", async () => {
    await withDataDir(
      {
        "pool-registry.json": JSON.stringify({ a1: record("a1"), bad: { address: "bad" } }),
        "reports.json": JSON.stringify([report("11111111-1111-1111-8111-111111111111"), { id: "nope" }]),
        "collector-state.json": JSON.stringify({
          lastRunAt: "2026-12-03T10:00:00.000Z",
          lastRunOk: true,
          lastRunSummary: "ok",
          tradeCursor: 3,
          runsTotal: 2,
          snapshotsTotal: 21,
        }),
      },
      async (dir) => {
        const f = fakeTarget();
        const summary = await importLocalData(f.target, { dataDir: dir });
        expect(summary.registry).toMatchObject({ read: 2, invalid: 1, pools: 1, imported: 1 });
        expect(Object.keys(f.savedRegistry ?? {})).toEqual(["a1"]);
        expect(summary.reports).toMatchObject({ read: 2, invalid: 1, imported: 1, duplicates: 0 });
        expect(f.savedReports?.map((r) => r.id)).toEqual(["11111111-1111-1111-8111-111111111111"]);
        expect(summary.state).toBe("imported");
        expect(f.savedState?.runsTotal).toBe(2);
      },
    );
  });

  it("skips collector state when the target already recorded runs", async () => {
    await withDataDir(
      {
        "collector-state.json": JSON.stringify({
          lastRunAt: "2026-12-03T10:00:00.000Z",
          lastRunOk: true,
          lastRunSummary: "old",
          tradeCursor: 0,
          runsTotal: 5,
          snapshotsTotal: 50,
        }),
      },
      async (dir) => {
        const f = fakeTarget({
          loadCollectorState: async () => ({
            lastRunAt: "2026-12-03T11:00:00.000Z",
            lastRunOk: true,
            lastRunSummary: "newer",
            tradeCursor: 1,
            runsTotal: 9,
            snapshotsTotal: 90,
          }),
        });
        const summary = await importLocalData(f.target, { dataDir: dir });
        expect(summary.state).toBe("skipped-target-not-empty");
        expect(f.savedState).toBeNull();
      },
    );
  });

  it("missing files are not an error", async () => {
    await withDataDir({}, async (dir) => {
      const f = fakeTarget();
      const summary = await importLocalData(f.target, { dataDir: dir });
      expect(summary.errors).toEqual([]);
      expect(summary.state).toBe("missing-file");
    });
  });
});
