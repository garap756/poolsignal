// GET /api/v1/survival — liquidity survival cohort summary.
// Built from the local registry + snapshot history (Phase 2, JSONL store).
// Honest by design: cohorts only exist from the day PoolSignal started
// observing; checkpoints that are not yet observable report "pending"
// with a null rate — no historical survival is ever claimed.

import { connection } from "next/server";
import { fail, ok } from "@/lib/api/response";
import { buildSurvivalSummary } from "@/lib/survival/cohorts";
import { loadRegistry } from "@/lib/survival/registry";
import { readAllSnapshots } from "@/lib/store/local-snapshots";

export async function GET() {
  await connection();
  try {
    const registry = await loadRegistry();
    const records = Object.values(registry).sort((a, b) =>
      b.firstSeenAt.localeCompare(a.firstSeenAt),
    );
    const snapshots = await readAllSnapshots();
    const summary = buildSurvivalSummary(records, snapshots);
    return ok(summary, "poolsignal:survival", "live");
  } catch (err) {
    return fail(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Failed to build the survival summary.",
    );
  }
}
