// POST /api/v1/reports/[id]/publish — approved -> published.
// Policy gate (guardrail 7): a report may only be published after it
// passed evidence validation AND was explicitly approved. Publishing a
// draft, or a report that failed validation, is refused.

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
  if (report.status !== "approved") {
    return fail(
      409,
      "INVALID_STATUS",
      `Only an approved report can be published (current status: ${report.status}). Publish requires approve first.`,
    );
  }
  if (!report.validation.passed) {
    return fail(
      422,
      "VALIDATION_FAILED",
      "Report cannot be published: evidence validation failed.",
    );
  }
  report.status = "published";
  report.publishedAt = new Date().toISOString();
  report.updatedAt = report.publishedAt;
  await saveReport(report);
  return ok(report, "poolsignal:research", "live");
}
