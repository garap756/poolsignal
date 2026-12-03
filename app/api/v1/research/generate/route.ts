// POST /api/v1/research/generate — run the AI research pipeline for a pool.
// Body: { address: string, focus?: "overview" | "liquidity" | "survival" | "risk" }.
// Returns the draft report (status "draft") with findings, memo, and the
// validation result. Publishing is a separate, gated step.

import { fail, mapErrorToResponse, ok } from "@/lib/api/response";
import { isPoolAddress } from "@/lib/research/evidence";
import { generateResearch } from "@/lib/research/orchestrator";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "BAD_REQUEST", "Request body must be valid JSON.");
  }
  const address =
    body && typeof body === "object" && "address" in body
      ? String((body as { address?: unknown }).address ?? "")
      : "";
  if (!isPoolAddress(address)) {
    return fail(400, "BAD_REQUEST", "Body field 'address' must be a valid Solana pool address.");
  }
  try {
    const report = await generateResearch(
      address,
      body && typeof body === "object" ? (body as { focus?: unknown }).focus : undefined,
    );
    return ok(report, "poolsignal:research", "live", 201);
  } catch (err) {
    return mapErrorToResponse(err, "poolsignal:research");
  }
}
