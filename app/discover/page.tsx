import { connection } from "next/server";
import { getPool, getPoolOHLCV, normalizePool, parseOhlcvRows } from "@/lib/coingecko/adapter";
import { getCanonicalPeerGroup, loadNewPools } from "@/lib/pools/load-pools";
import { FORMULA_VERSION, type PoolScoreSet } from "@/lib/analytics";
import {
  emptyPeerGroup,
  scoreKindLabel,
  scorePoolCanonical,
} from "@/lib/analytics/score-service";
import { DataBadge, ScoreCell, fmtPct, fmtUsd } from "../components/ui-bits";


export const instant = false; // allow blocking dynamic render (live market data)

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<{ pool?: string }>;
}) {
  await connection(); // must run at request time (live market data)
  const { pool: poolAddress } = await searchParams;
  const loaded = await loadNewPools(20);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Discover</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Newest Solana pools, scored the moment they appear. Sort by Market Quality —
            then open a pool to see the evidence behind its scores.
          </p>
        </div>
        <DataBadge kind={loaded.dataKind} source={loaded.source} fetchedAt={loaded.fetchedAt} />
      </div>

      {loaded.fallbackReason && (
        <div className="rounded border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          {loaded.fallbackReason}
        </div>
      )}

      {poolAddress && <PoolDetail address={poolAddress} />}

      {loaded.pools.length === 0 ? (
        <div className="rounded border border-dashed border-white/15 bg-surface p-6 text-center text-sm text-muted">
          No new pools right now — the source returned an empty list.
        </div>
      ) : (
        <div className="overflow-x-auto rounded border border-white/10 bg-surface">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Pool</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Reserve</th>
                <th className="px-3 py-2 text-right">Vol 24h</th>
                <th className="px-3 py-2 text-right">Chg 24h</th>
                <th className="px-3 py-2 text-right">LHS</th>
                <th className="px-3 py-2 text-right">VQS*</th>
                <th className="px-3 py-2 text-right">MQS</th>
                <th className="px-3 py-2 text-right">Hype Gap</th>
                <th className="px-3 py-2 text-right">DC</th>
              </tr>
            </thead>
            <tbody>
              {[...loaded.pools]
                .sort((a, b) => (b.scores.mqs.value ?? -1) - (a.scores.mqs.value ?? -1))
                .map(({ pool, scores }) => (
                  <tr key={pool.address} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <a href={`/discover?pool=${pool.address}`} className="font-medium text-primary hover:underline">
                        {pool.name}
                      </a>
                      <span className="block font-mono text-[11px] text-muted">
                        {pool.dexId} · created {pool.poolCreatedAt ? new Date(pool.poolCreatedAt).toLocaleString("en-GB") : "—"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{pool.priceUsd ? `$${pool.priceUsd}` : "—"}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtUsd(pool.reserveUsd)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtUsd(pool.volume24hUsd)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtPct(pool.priceChange24hPct)}</td>
                    <ScoreCell value={scores.lhs.value} label="LHS" title={scores.lhs.reason} />
                    <ScoreCell value={scores.vqs.value} label="VQS · percentile" title={scores.vqs.reason} />
                    <ScoreCell value={scores.mqs.value} label="MQS" title={scores.mqs.reason} />
                    <ScoreCell value={scores.hypeGap.value} label="Hype Gap" title={scores.hypeGap.reason} />
                    <ScoreCell value={scores.dc.value} label="DC" title={scores.dc.reason} />
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-muted">
        Scores use formula v{FORMULA_VERSION}. VQS is a percentile against the
        canonical peer group ({loaded.peerGroup.size} newest Solana pools,
        group <span className="font-mono">{loaded.peerGroup.id}</span>, bucket{" "}
        {loaded.peerGroup.bucket} UTC) — the same group on every page, so a
        pool scores identically on Discover and on its detail view. ACS is a
        detail-only diagnostic (needs hourly OHLCV) and is not part of MQS.
        Provenance (source endpoint + fetch time) is shown per page and per
        score in the API responses.
      </p>
    </div>
  );
}

type PoolDetailLoad =
  | {
      ok: true;
      pool: ReturnType<typeof normalizePool>;
      candles: ReturnType<typeof parseOhlcvRows>;
      scores: PoolScoreSet;
    }
  | { ok: false; status: number };

// Data loading only — no JSX here, so try/catch is safe (React cannot
// catch rendering errors, hence the lint rule against JSX in try/catch).
async function loadPoolDetail(address: string): Promise<PoolDetailLoad> {
  try {
    const [poolRes, ohlcvRes] = await Promise.all([
      getPool(address),
      getPoolOHLCV(address, "hour", 1, 24).catch(() => null),
    ]);
    const pool = normalizePool(poolRes.data.data, poolRes.source, poolRes.fetchedAt);
    const candles = ohlcvRes ? parseOhlcvRows(ohlcvRes.data.data.attributes.ohlcv_list) : [];
    // Same canonical peer group as the list (cached per UTC-minute bucket).
    // Before v1.1.0 the detail scored against the singleton [own turnover],
    // which forced VQS to exactly 50.0 — see docs/score-consistency-audit.md.
    let peerGroup;
    try {
      peerGroup = await getCanonicalPeerGroup();
    } catch {
      peerGroup = emptyPeerGroup(pool.fetchedAt);
    }
    const scores = scorePoolCanonical(pool, peerGroup, {
      hourlyVolumesUsd: candles.map((c) => c.volumeUsd),
      ohlcvPointsPresent: candles.length,
      ohlcvPointsRequested: 24,
      sourceKind: "live",
    });
    return { ok: true, pool, candles, scores };
  } catch (err) {
    const status =
      err && typeof err === "object" && "status" in err ? (err as { status: number }).status : 500;
    return { ok: false, status };
  }
}

async function PoolDetail({ address }: { address: string }) {
  const loaded = await loadPoolDetail(address);
  if (!loaded.ok) {
    return (
      <div className="rounded border border-risk/40 bg-risk/10 p-4 text-sm">
        <span className="font-semibold text-risk">Pool detail unavailable</span>
        <span className="text-muted">
          {" "}
          — CoinGecko returned HTTP {loaded.status} for this address. It may not exist, or the
          API is rate-limited (429). Try another pool or retry later.
        </span>
      </div>
    );
  }
  const { pool, candles, scores } = loaded;
  return (
    <section className="rounded border border-primary/40 bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold">{pool.name}</h2>
        <DataBadge kind="live" source={pool.source} fetchedAt={pool.fetchedAt} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
        <DetailStat label="LHS" value={scores.lhs.value} kind="absolute" reason={scores.lhs.reason} />
        <DetailStat
          label="VQS"
          value={scores.vqs.value}
          kind={scoreKindLabel(scores.vqs.kind, scores.peer_group_size)}
          reason={scores.vqs.reason}
        />
        <DetailStat
          label="ACS"
          value={scores.acs.value}
          kind="absolute · detail diagnostic"
          reason={scores.acs.reason}
        />
        <DetailStat label="Hype Gap" value={scores.hypeGap.value} kind="difference" reason={scores.hypeGap.reason} />
        <DetailStat label="DC" value={scores.dc.value} kind="absolute" reason={scores.dc.reason} />
        <DetailStat label="MQS" value={scores.mqs.value} kind="absolute" reason={scores.mqs.reason} />
      </div>
      <div className="mt-4 rounded border border-white/10 bg-bg p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide">Data Confidence breakdown</h3>
          <span className="font-mono text-xs text-muted">
            {scores.dc.value === null ? "n/a" : `${scores.dc.value.toFixed(1)} / 100`}
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <ConfidenceComponent label="Field completeness" value={scores.dc.components.completeness} />
          <ConfidenceComponent label="Source trust" value={scores.dc.components.sourceTrust} />
          <ConfidenceComponent label="Freshness" value={scores.dc.components.freshness} />
        </div>
        <p className="mt-3 text-[11px] text-muted">
          Components are shown as normalized 0–100 inputs. DC is their weighted,
          renormalized aggregate; it is not a probability that the pool is safe.
        </p>
      </div>
      <p className="mt-3 text-xs text-muted">
        VQS is a {scoreKindLabel(scores.vqs.kind, scores.peer_group_size)} — the
        pool&apos;s turnover ranked against the canonical peer group, not an
        absolute quality. ACS is shown for diagnosis only and is not part of
        MQS since formula v1.1.0 (it needs hourly OHLCV, unavailable in list
        context). Scores show n/a with the reason when data is insufficient.
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        <DetailItem label="Reserve" value={fmtUsd(pool.reserveUsd)} />
        <DetailItem label="Volume 24h" value={fmtUsd(pool.volume24hUsd)} />
        <DetailItem label="FDV" value={fmtUsd(pool.fdvUsd)} />
        <DetailItem label="Price change 24h" value={fmtPct(pool.priceChange24hPct)} />
        <DetailItem label="Buys / sells 24h" value={`${pool.txns24hBuys ?? "—"} / ${pool.txns24hSells ?? "—"}`} />
        <DetailItem label="OHLCV candles" value={`${candles.length} / 24 hourly`} />
        <DetailItem label="Data Confidence" value={scores.dc.value === null ? "n/a" : `${scores.dc.value.toFixed(1)} / 100`} />
        <DetailItem label="Formula" value={`v${scores.formula_version}`} />
        <DetailItem label="Peer group" value={scores.peer_group_id ?? "n/a"} />
        <DetailItem label="Peer group size" value={String(scores.peer_group_size)} />
        <DetailItem label="Score snapshot" value={scores.score_snapshot_id} />
        <DetailItem label="Calculated at" value={new Date(scores.calculated_at).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" }) + " WIB"} />
      </dl>
      <p className="mt-3 font-mono text-[11px] text-muted">Pool address: {pool.address}</p>
    </section>
  );
}

function ConfidenceComponent({ label, value }: { label: string; value: number }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-mono">{percent}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded bg-surface">
        <div className="h-full rounded bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function DetailStat({ label, value, kind, reason }: { label: string; value: number | null; kind: string; reason?: string }) {
  return (
    <div className="rounded bg-bg p-3">
      <div className="font-mono text-xl font-bold">{value === null ? "n/a" : value.toFixed(1)}</div>
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className="text-[11px] text-muted">{kind}</div>
      {value === null && reason && <div className="mt-1 text-[11px] text-warning">{reason}</div>}
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  );
}
