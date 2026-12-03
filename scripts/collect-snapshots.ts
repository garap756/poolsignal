// PoolSignal snapshot collector — CLI.
// Usage:
//   npm run collect:snapshots              # full run (discovery + snapshot + trades)
//   npm run collect:snapshots -- --mode=discovery
//   npm run collect:snapshots -- --mode=snapshot --tracked-limit=20
// Loads .env (server-side only; values are never printed). Intended for a
// local cron (every 2 min discovery, every 5 min snapshot) until the
// Vercel Cron / external scheduler hits POST /api/v1/jobs/snapshot.
// Exit 0 when the run completes without errors, 1 when partial/failed.

import { readFileSync } from "node:fs";
import path from "node:path";

for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

import { collectSnapshots, type CollectMode } from "../lib/survival/collector";

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

async function main(): Promise<void> {
  const modeRaw = arg("mode") ?? "full";
  const mode: CollectMode =
    modeRaw === "discovery" || modeRaw === "snapshot" ? modeRaw : "full";
  const trackedLimit = arg("tracked-limit") ? Number(arg("tracked-limit")) : undefined;
  const discoveryLimit = arg("discovery-limit") ? Number(arg("discovery-limit")) : undefined;
  const tradesPerRun = arg("trades-per-run") ? Number(arg("trades-per-run")) : undefined;

  console.log("PoolSignal — snapshot collector");
  console.log(`Mode: ${mode} · Time: ${new Date().toISOString()}\n`);

  const report = await collectSnapshots({ mode, trackedLimit, discoveryLimit, tradesPerRun });

  console.log(`Started:  ${report.startedAt}`);
  console.log(`Finished: ${report.finishedAt}`);
  console.log(`Status:   ${report.ok ? "OK" : report.partial ? "PARTIAL" : "FAILED"}`);
  console.log(`Source:   ${report.source}`);
  console.log(`Discovered pools: ${report.discovered} (newly registered: ${report.newlyRegistered})`);
  console.log(`Snapshots written: ${report.snapshotsWritten} (duplicates skipped: ${report.snapshotsSkippedDuplicate})`);
  console.log(`last_trade_at updated: ${report.tradesUpdated}`);
  console.log(`Pools tracked: ${report.poolsTracked}`);
  if (report.errors.length > 0) {
    console.log("Errors:");
    for (const e of report.errors) console.log(`  - ${e}`);
  }
  if (!report.ok) process.exit(1);
}

main().catch((err) => {
  console.error("Collector crashed:", err);
  process.exit(1);
});
