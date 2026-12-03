// POST /api/v1/proofs/verify — verify a Memo transaction against a report.
// Body: { reportId: string, signature: string }.
// Verification is done against devnet RPC, never by trusting the
// signature the browser sends: the transaction must exist, be
// confirmed/finalized, carry a PoolSignal v1 memo, and its hash must
// equal the hash of the report. On success the proof is saved on the
// report.

import { fail, ok } from "@/lib/api/response";
import { verifyProofTx } from "@/lib/proof/solana";
import { getReport, saveReport } from "@/lib/research/store";

const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{80,90}$/;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Request body must be valid JSON.");
  }
  const reportId =
    body && typeof body === "object" ? String((body as { reportId?: unknown }).reportId ?? "") : "";
  const signature =
    body && typeof body === "object" ? String((body as { signature?: unknown }).signature ?? "") : "";
  if (!reportId) {
    return fail(400, "BAD_REQUEST", "Body field 'reportId' is required.");
  }
  if (!SIGNATURE_RE.test(signature)) {
    return fail(400, "BAD_REQUEST", "Body field 'signature' must be a valid Solana transaction signature (base58).");
  }
  const report = await getReport(reportId);
  if (!report) {
    return fail(404, "NOT_FOUND", `No report with id "${reportId}".`);
  }
  if (report.status !== "published") {
    return fail(
      409,
      "INVALID_STATUS",
      "Proof verification is available only for published reports.",
    );
  }
  if (!report.validationPassed || !report.validation.passed) {
    return fail(
      422,
      "VALIDATION_FAILED",
      "A report that failed evidence validation cannot be verified as a PoolSignal proof.",
    );
  }
  try {
    const result = await verifyProofTx(report, signature);
    if (result.verified) {
      report.proof = {
        signature,
        slot: result.slot,
        verifiedAt: new Date().toISOString(),
        explorerUrl: result.explorerUrl,
        memoHash: result.memoHash ?? "",
      };
      report.updatedAt = new Date().toISOString();
      await saveReport(report);
    }
    return ok(result, "solana:devnet", "live");
  } catch (err) {
    return fail(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Proof verification failed.",
    );
  }
}
