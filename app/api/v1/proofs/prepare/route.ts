// POST /api/v1/proofs/prepare — build the unsigned Memo transaction that
// anchors a report's SHA-256 hash on Solana devnet.
// Body: { reportId: string, feePayer: string (wallet public key, base58) }.
// The wallet signs and sends the transaction; the server never sees a
// private key. Devnet only — never mainnet.

import { PublicKey } from "@solana/web3.js";
import { fail, ok } from "@/lib/api/response";
import { prepareProofTx } from "@/lib/proof/solana";
import { getReport } from "@/lib/research/store";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Request body must be valid JSON.");
  }
  const reportId =
    body && typeof body === "object" ? String((body as { reportId?: unknown }).reportId ?? "") : "";
  const feePayer =
    body && typeof body === "object" ? String((body as { feePayer?: unknown }).feePayer ?? "") : "";
  if (!reportId) {
    return fail(400, "BAD_REQUEST", "Body field 'reportId' is required.");
  }
  let feePayerKey: PublicKey;
  try {
    feePayerKey = new PublicKey(feePayer);
  } catch {
    return fail(400, "BAD_REQUEST", "Body field 'feePayer' must be a valid Solana public key (base58).");
  }
  const report = await getReport(reportId);
  if (!report) {
    return fail(404, "NOT_FOUND", `No report with id "${reportId}".`);
  }
  if (report.status !== "published") {
    return fail(
      409,
      "INVALID_STATUS",
      "Proof preparation is available only for published reports.",
    );
  }
  if (!report.validationPassed || !report.validation.passed) {
    return fail(
      422,
      "VALIDATION_FAILED",
      "A report that failed evidence validation cannot be anchored on-chain.",
    );
  }
  try {
    const prepared = await prepareProofTx(report, feePayerKey.toBase58());
    return ok(prepared, "solana:devnet", "live");
  } catch (err) {
    return fail(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Failed to prepare the proof transaction.",
    );
  }
}
