import { connection } from "next/server";
import { loadNewPools, loadTrendingPools } from "@/lib/pools/load-pools";
import { mapErrorToResponse, ok } from "@/lib/api/response";


export async function GET() {
  await connection();
  try {
    const [fresh, trending] = await Promise.all([loadNewPools(20), loadTrendingPools(5)]);
    const dataKind = fresh.dataKind === "live" && trending.dataKind === "live" ? "live" : "mock";
    return ok(
      {
        newPoolsCount: fresh.pools.length,
        trendingCount: trending.pools.length,
        topByMqs: fresh.pools
          .filter((p) => p.scores.mqs.value !== null)
          .sort((a, b) => (b.scores.mqs.value ?? 0) - (a.scores.mqs.value ?? 0))
          .slice(0, 5)
          .map((p) => ({
            address: p.pool.address,
            name: p.pool.name,
            mqs: p.scores.mqs.value,
            lhs: p.scores.lhs.value,
            hypeGap: p.scores.hypeGap.value,
          })),
        fallbackReason: fresh.fallbackReason ?? trending.fallbackReason ?? null,
      },
      fresh.source,
      dataKind,
    );
  } catch (err) {
    return mapErrorToResponse(err, "/onchain/networks/solana/new_pools");
  }
}
