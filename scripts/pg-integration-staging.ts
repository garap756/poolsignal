// Staging integration test for PoolSignal 2.0 Postgres persistence.
// Run against a REAL Postgres (local staging or cloud), never against the
// JSONL fallback: DATABASE_URL must be set.
//   DATABASE_URL=postgresql://user:pass@host:5432/db npx tsx scripts/pg-integration-staging.ts
//
// Covers the Phase 5b staging checklist:
//   1. migrations applied (checkPgConnection healthy)
//   2. duplicate snapshots in one minute are rejected (dedupe_key)
//   3. two overlapping collectors cannot both hold the advisory lock
//   4. report + evidence round-trip (incl. idempotent re-save)
//   5. collector job history is recorded
//   6. database outage is reported, never silently swallowed
// Exit 0 = all pass, exit 1 = any failure. No CoinGecko calls are made.

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { acquirePgAdvisoryLock, checkPgConnection, getPgPool } from "../lib/db/client";
import { appendSnapshot, readSnapshotsByAddress, snapshotCount } from "../lib/store/local-snapshots";
import { finishCollectorJob, startCollectorJob } from "../lib/survival/job-store";
import { getReport, saveReportWithEvidence } from "../lib/research/store";
import type { EvidenceFact, ResearchReport } from "../lib/research/types";

const TEST_POOL = "9CDTpbuK4NAkJrvmqNBDkfsGubLDgAjug3QrDfscUjGv";
const MINUTE = "2026-12-04T00:30:00.000Z";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

async function outageProbe(): Promise<void> {
  // Runs in a child process with an unreachable DATABASE_URL.
  const health = await checkPgConnection();
  check("outage: checkPgConnection reports unhealthy", health.configured && !health.healthy, health.error ?? "");
  let threw = false;
  try {
    await appendSnapshot({
      kind: "pool_snapshot",
      address: TEST_POOL,
      fetchedAt: MINUTE,
      source: "outage-probe",
      payload: { pool: { name: "OUTAGE / SOL" } },
    });
  } catch {
    threw = true;
  }
  check("outage: appendSnapshot throws instead of silently failing", threw);
  process.exit(failures === 0 ? 0 : 1);
}

async function main(): Promise<void> {
  if (process.argv.includes("--outage-probe")) {
    await outageProbe();
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required.");
    process.exit(1);
  }

  // 1. Migration health.
  const health = await checkPgConnection();
  check("migrations: checkPgConnection healthy", health.configured && health.healthy, health.error ?? "");

  // 2. Duplicate snapshot in the same UTC minute.
  const snapshot = {
    kind: "pool_snapshot" as const,
    address: TEST_POOL,
    fetchedAt: MINUTE,
    source: "pg-integration-staging",
    payload: {
      pool: {
        name: "STAGE / SOL",
        dexId: "pump-fun",
        baseTokenId: "solana_TestBase11111111111111111111111111111111",
        quoteTokenId: "solana_So11111111111111111111111111111111111111112",
        poolCreatedAt: "2026-12-04T00:00:00.000Z",
        priceUsd: 0.001,
        reserveUsd: 5000,
        volume24hUsd: 1200,
        fdvUsd: 10000,
        marketCapUsd: null,
        priceChange24hPct: -11.78,
        txns24hBuys: 42,
        txns24hSells: 30,
      },
    },
  };
  const first = await appendSnapshot(snapshot);
  const second = await appendSnapshot(snapshot);
  const rows = await readSnapshotsByAddress(TEST_POOL, 10);
  check("dedupe: first insert accepted", first === true);
  check("dedupe: second insert in same minute rejected", second === false);
  check("dedupe: exactly one snapshot stored", rows.length === 1, `got ${rows.length}`);
  check("dedupe: stored payload round-trips", (rows[0]?.payload as { pool?: { name?: string } })?.pool?.name === "STAGE / SOL");

  // 3. Advisory lock: two overlapping collectors.
  const release = await acquirePgAdvisoryLock("poolsignal:snapshot-collector");
  let secondLocked = false;
  try {
    await acquirePgAdvisoryLock("poolsignal:snapshot-collector");
  } catch (error) {
    secondLocked = error instanceof Error && error.message.includes("already running");
  }
  check("lock: second collector is refused while first holds the lock", secondLocked);
  await release();
  let reacquired = false;
  try {
    const releaseAgain = await acquirePgAdvisoryLock("poolsignal:snapshot-collector");
    await releaseAgain();
    reacquired = true;
  } catch {
    reacquired = false;
  }
  check("lock: lock is acquirable again after release", reacquired);

  // 4. Report + evidence round-trip.
  const reportId = randomUUID();
  const report: ResearchReport = {
    id: reportId,
    poolAddress: TEST_POOL,
    poolName: "STAGE / SOL",
    createdAt: "2026-12-04T00:31:00.000Z",
    focus: "staging integration test",
    findings: [],
    memoMarkdown: "Staging report for Postgres integration test.",
    memoMode: "template",
    validationPassed: true,
    formulaVersion: "1.1.0",
    status: "draft",
    updatedAt: "2026-12-04T00:31:00.000Z",
    publishedAt: null,
    validation: { passed: true, checkedAt: "2026-12-04T00:31:00.000Z", violations: [] },
    llm: null,
    shareCard: null,
    proof: null,
  };
  const facts: EvidenceFact[] = [
    {
      id: "fact-reserve",
      label: "reserveUsd",
      value: 5000,
      unit: "USD",
      source: "/onchain/networks/solana/pools/" + TEST_POOL,
      fetchedAt: MINUTE,
    },
    {
      id: "fact-change",
      label: "priceChange24hPct",
      value: -11.78,
      unit: "%",
      source: "/onchain/networks/solana/pools/" + TEST_POOL,
      fetchedAt: MINUTE,
    },
  ];
  await saveReportWithEvidence(report, facts);
  const loaded = await getReport(reportId);
  check("evidence: report round-trips", loaded?.id === reportId && loaded?.poolName === "STAGE / SOL");
  const pg = getPgPool();
  const evidenceRows = await pg!.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM report_evidence WHERE report_id = $1::uuid",
    [reportId],
  );
  check("evidence: 2 facts persisted", evidenceRows.rows[0]?.count === "2", `got ${evidenceRows.rows[0]?.count}`);
  await saveReportWithEvidence(report, facts);
  const evidenceRowsAgain = await pg!.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM report_evidence WHERE report_id = $1::uuid",
    [reportId],
  );
  check("evidence: re-save is idempotent", evidenceRowsAgain.rows[0]?.count === "2", `got ${evidenceRowsAgain.rows[0]?.count}`);

  // 5. Collector job history.
  const jobId = await startCollectorJob("2026-12-04T00:32:00.000Z", { mode: "full" });
  check("job: startCollectorJob returns an id", typeof jobId === "string" && jobId.length > 0);
  await finishCollectorJob(jobId!, {
    startedAt: "2026-12-04T00:32:00.000Z",
    finishedAt: "2026-12-04T00:32:05.000Z",
    ok: true,
    partial: false,
    mode: "full",
    discovered: 1,
    newlyRegistered: 1,
    snapshotsWritten: 1,
    snapshotsSkippedDuplicate: 1,
    tradesUpdated: 0,
    poolsTracked: 1,
    errors: [],
    dataKind: "live",
    source: "pg-integration-staging",
  });
  const jobRows = await pg!.query<{ status: string }>(
    "SELECT status FROM job_runs WHERE id = $1::uuid",
    [jobId],
  );
  check("job: finishCollectorJob records success", jobRows.rows[0]?.status === "success", `got ${jobRows.rows[0]?.status}`);

  // 6. Outage probe in a child process (separate pg pool).
  const probe = spawnSync(
    "npx",
    ["tsx", "scripts/pg-integration-staging.ts", "--outage-probe"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://127.0.0.1:59999/unreachable?connectTimeoutMS=2000",
      },
      encoding: "utf8",
      timeout: 60_000,
    },
  );
  console.log(probe.stdout.trim());
  check("outage: child probe passes", probe.status === 0, `exit ${probe.status}: ${probe.stderr.slice(0, 200)}`);

  const total = await snapshotCount();
  console.log(`snapshotsTotal in database: ${total}`);
  console.log(failures === 0 ? "ALL INTEGRATION TESTS PASSED" : `${failures} INTEGRATION TEST(S) FAILED`);
  await pg?.end();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error("integration test crashed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
