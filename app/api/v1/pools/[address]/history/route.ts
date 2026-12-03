// GET /api/v1/pools/[address]/history — snapshot history of one pool.
// Returns the registry record (createdOn / firstSeenAt / lastTradeAt kept
// distinct) plus every snapshot as a history point with its status at that
// moment. When the pool is not tracked yet, one live detail fetch registers
// it and seeds the first snapshot — history then honestly starts "now".

import { connection } from "next/server";
import { getPool, normalizePool } from "@/lib/coingecko/adapter";
import { fail, mapErrorToResponse, ok } from "@/lib/api/response";
import { buildPoolHistory } from "@/lib/survival/cohorts";
import { loadRegistry, registerPool, saveRegistry } from "@/lib/survival/registry";
import { appendSnapshot, readAllSnapshots } from "@/lib/store/local-snapshots";
import { emptyPeerGroup, scorePoolCanonical } from "@/lib/analytics/score-service";
import { getCanonicalPeerGroup } from "@/lib/pools/load-pools";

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
    const registry = await loadRegistry();
    let record = registry[address];
    if (!record) {
      // First sight: register from a live detail fetch (no history claimed
      // before this moment — firstSeenAt is now).
      const res = await getPool(address);
      const pool = normalizePool(res.data.data, res.source, res.fetchedAt);
      const { record: fresh } = registerPool(registry, pool, new Date().toISOString());
      record = fresh;
      // Seed snapshot scored against the canonical peer group (v1.1.0) —
      // never the singleton [own turnover] that forced VQS to 50.0.
      let peerGroup;
      try {
        peerGroup = await getCanonicalPeerGroup();
      } catch {
        peerGroup = emptyPeerGroup(pool.fetchedAt);
      }
      const scores = scorePoolCanonical(pool, peerGroup, { sourceKind: "live" });
      await appendSnapshot({
        kind: "pool_snapshot",
        address: pool.address,
        fetchedAt: pool.fetchedAt,
        source: res.source,
        payload: { pool, scores },
      });
      await saveRegistry(registry);
    }
    const snapshots = await readAllSnapshots();
    const history = buildPoolHistory(record, snapshots);
    return ok(history, "poolsignal:survival", "live");
  } catch (err) {
    return mapErrorToResponse(err, `/onchain/networks/solana/pools/${address}`);
  }
}
