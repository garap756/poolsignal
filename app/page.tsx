import { connection } from "next/server";
import { loadNewPools, loadTrendingPools } from "@/lib/pools/load-pools";
import { FORMULA_VERSION } from "@/lib/analytics";
import { DataBadge, ScoreCell, fmtPct, fmtUsd } from "./components/ui-bits";


export const instant = false; // allow blocking dynamic render (live market data)

export default async function CommandCenter() {
  await connection(); // must run at request time (live market data)
  let fresh;
  let trending;
  let error: string | null = null;
  try {
    [fresh, trending] = await Promise.all([loadNewPools(10), loadTrendingPools(5)]);
  } catch (err) {
    error =
      err instanceof Error ? err.message : "Failed to load market data.";
    return (
      <div className="rounded border border-risk/40 bg-risk/10 p-6">
        <h1 className="text-xl font-bold text-risk">Market data unavailable</h1>
        <p className="mt-2 text-sm text-muted">
          CoinGecko is unreachable right now ({error}). This is an error state, not empty
          data — retry in a minute. If the public plan is rate-limited (429), set the
          Analyst key in .env (see README).
        </p>
      </div>
    );
  }

  const topMqs = [...fresh.pools]
    .filter((p) => p.scores.mqs.value !== null)
    .sort((a, b) => (b.scores.mqs.value ?? 0) - (a.scores.mqs.value ?? 0))
    .slice(0, 3);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Command Center</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Is a Solana token&apos;s rally backed by real liquidity? PoolSignal scores every
            new pool on Liquidity Health, Market Quality, and Hype Gap — every number
            traceable to its CoinGecko source and fetch time.
          </p>
        </div>
        <DataBadge kind={fresh.dataKind} source={fresh.source} fetchedAt={fresh.fetchedAt} />
      </div>

      {fresh.fallbackReason && (
        <div className="rounded border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          {fresh.fallbackReason}
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="New pools (latest page)" value={String(fresh.pools.length)} />
        <Stat label="Trending pools" value={String(trending.pools.length)} />
        <Stat
          label="Top MQS"
          value={topMqs[0] ? `${topMqs[0].scores.mqs.value?.toFixed(1)} — ${topMqs[0].pool.name}` : "n/a"}
        />
        <Stat label="Formula version" value={FORMULA_VERSION} />
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Newest Solana pools</h2>
          <a href="/discover" className="text-sm text-primary hover:underline">
            Open Discover →
          </a>
        </div>
        {fresh.pools.length === 0 ? (
          <EmptyState />
        ) : (
          <PoolTable pools={fresh.pools} />
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Trending pools</h2>
        {trending.pools.length === 0 ? (
          <EmptyState />
        ) : (
          <PoolTable pools={trending.pools} />
        )}
      </section>

      <section className="rounded border border-white/10 bg-surface p-4 text-sm text-muted">
        <h2 className="mb-1 font-semibold text-text">How to read a score</h2>
        <p>
          <span className="text-positive">LHS</span> — Liquidity Health (0–100): reserve depth,
          price stability, age. <span className="text-positive">MQS</span> — Market Quality
          composite. <span className="text-warning">Hype Gap</span> — price momentum minus
          liquidity confirmation; positive means price is running ahead of liquidity.{" "}
          <span className="text-positive">VQS</span> is a percentile: the pool&apos;s turnover
          ranked against the canonical peer group of the {fresh.peerGroup.size} newest
          Solana pools (group{" "}
          <span className="font-mono">{fresh.peerGroup.id}</span>, bucket{" "}
          {fresh.peerGroup.bucket} UTC). Scores show{" "}
          <span className="font-mono">n/a</span> when data is insufficient — PoolSignal
          never invents a zero.
        </p>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-white/10 bg-surface p-4">
      <div className="font-mono text-xl font-bold text-text">{value}</div>
      <div className="mt-1 text-xs uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded border border-dashed border-white/15 bg-surface p-6 text-center text-sm text-muted">
      No pools available right now — the source returned an empty list. Nothing is hidden;
      check back after the next fetch.
    </div>
  );
}

function PoolTable({ pools }: { pools: Awaited<ReturnType<typeof loadNewPools>>["pools"] }) {
  return (
    <div className="overflow-x-auto rounded border border-white/10 bg-surface">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
            <th className="px-3 py-2">Pool</th>
            <th className="px-3 py-2 text-right">Reserve</th>
            <th className="px-3 py-2 text-right">Vol 24h</th>
            <th className="px-3 py-2 text-right">Chg 24h</th>
            <th className="px-3 py-2 text-right">LHS</th>
            <th className="px-3 py-2 text-right">MQS</th>
            <th className="px-3 py-2 text-right">Hype Gap</th>
          </tr>
        </thead>
        <tbody>
          {pools.map(({ pool, scores }) => (
            <tr key={pool.address} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
              <td className="px-3 py-2">
                <a href={`/discover?pool=${pool.address}`} className="font-medium text-primary hover:underline">
                  {pool.name}
                </a>
                <span className="block font-mono text-[11px] text-muted">
                  {pool.dexId} · {pool.address.slice(0, 8)}…{pool.address.slice(-4)}
                </span>
              </td>
              <td className="px-3 py-2 text-right font-mono">{fmtUsd(pool.reserveUsd)}</td>
              <td className="px-3 py-2 text-right font-mono">{fmtUsd(pool.volume24hUsd)}</td>
              <td className="px-3 py-2 text-right font-mono">{fmtPct(pool.priceChange24hPct)}</td>
              <ScoreCell value={scores.lhs.value} label="LHS" title={scores.lhs.reason} />
              <ScoreCell value={scores.mqs.value} label="MQS" title={scores.mqs.reason} />
              <ScoreCell value={scores.hypeGap.value} label="Hype Gap" title={scores.hypeGap.reason} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
