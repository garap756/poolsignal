// POST /api/v1/reports/[id]/approve — draft -> approved.
// Policy gate: only a report whose evidence validation passed may be
// approved. Approval is required before publishing.

import { fail, ok } from "@/lib/api/response";
import { getReport, saveReport } from "@/lib/research/store";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const report = await getReport(id);
  if (!report) {
    return fail(404, "NOT_FOUND", `No report with id "${id}".`);
  }
  if (report.status !== "draft") {
    return fail(
      409,
      "INVALID_STATUS",
      `Only a draft report can be approved (current status: ${report.status}).`,
    );
  }
  if (!report.validation.passed) {
    return fail(
      422,
      "VALIDATION_FAILED",
      `Report cannot be approved: evidence validation failed (${report.validation.violations.length} violation(s)).`,
    );
  }
  report.status = "approved";
  report.updatedAt = new Date().toISOString();
  await saveReport(report);
  return ok(report, "poolsignal:research", "live");
}
