// GET /api/v1/reports/[id] — one full research report (memo + findings).

import { fail, ok } from "@/lib/api/response";
import { getReport } from "@/lib/research/store";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const report = await getReport(id);
  if (!report) {
    return fail(404, "NOT_FOUND", `No report with id "${id}".`);
  }
  return ok(report, "poolsignal:research", "live");
}
