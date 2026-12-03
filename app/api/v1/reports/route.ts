// GET /api/v1/reports — list research reports (summaries, newest first).

import { fail, ok } from "@/lib/api/response";
import { loadReports } from "@/lib/research/store";
import { toSummary } from "@/lib/research/types";

export async function GET() {
  try {
    const reports = await loadReports();
    return ok(reports.map(toSummary), "poolsignal:research", "live");
  } catch (err) {
    return fail(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Failed to list reports.",
    );
  }
}
