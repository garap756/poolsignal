import type { NextRequest } from "next/server";
import { connection } from "next/server";
import { loadNewPools } from "@/lib/pools/load-pools";
import { fail, mapErrorToResponse, ok } from "@/lib/api/response";


export async function GET(req: NextRequest) {
  await connection();
  const limitParam = req.nextUrl.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return fail(400, "BAD_REQUEST", "Query param 'limit' must be an integer between 1 and 100.");
  }
  try {
    const loaded = await loadNewPools(limit);
    return ok(
      {
        pools: loaded.pools.map((p) => ({ ...p.pool, scores: p.scores })),
        fallbackReason: loaded.fallbackReason ?? null,
      },
      loaded.source,
      loaded.dataKind,
    );
  } catch (err) {
    return mapErrorToResponse(err, "/onchain/pools/megafilter");
  }
}
