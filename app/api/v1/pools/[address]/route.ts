import {
  getPool,
  getPoolOHLCV,
  normalizePool,
  parseOhlcvRows,
} from "@/lib/coingecko/adapter";
import { connection } from "next/server";
import { scorePool } from "@/lib/analytics";
import { computeTurnover } from "@/lib/analytics/vqs";
import { fail, mapErrorToResponse, ok } from "@/lib/api/response";
import { appendSnapshot } from "@/lib/store/local-snapshots";


const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  await connection();
  const { address } = await params;
  if (!SOLANA_ADDRESS_RE.test(address)) {
    return fail(400, "BAD_REQUEST", "Path param 'address' must be a valid Solana pool address.");
  }
  try {
    const [poolRes, ohlcvRes] = await Promise.all([
      getPool(address),
      getPoolOHLCV(address, "hour", 1, 24).catch(() => null),
    ]);
    const pool = normalizePool(poolRes.data.data, poolRes.source, poolRes.fetchedAt);
    const candles = ohlcvRes ? parseOhlcvRows(ohlcvRes.data.data.attributes.ohlcv_list) : [];
    const hourlyVolumes = candles.map((c) => c.volumeUsd);
    const scores = scorePool(pool, {
      hourlyVolumesUsd: hourlyVolumes,
      peerTurnovers: [computeTurnover(pool.volume24hUsd, pool.reserveUsd)].filter(
        (t): t is number => t !== null,
      ),
      ohlcvPointsPresent: candles.length,
      ohlcvPointsRequested: 24,
      sourceKind: "live",
    });
    await appendSnapshot({
      kind: "pool_snapshot",
      address: pool.address,
      fetchedAt: pool.fetchedAt,
      source: poolRes.source,
      payload: { pool, scores },
    });
    return ok({ pool, ohlcv: candles, scores }, poolRes.source, "live");
  } catch (err) {
    return mapErrorToResponse(err, `/onchain/networks/solana/pools/${address}`);
  }
}
