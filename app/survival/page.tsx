// PoolSignal — Liquidity Survival dashboard (/survival).
// Cohort survival at 1/7/30 days, by DEX/launchpad, built from the local
// snapshot history. Honest by design: observation started the day
// PoolSignal began collecting (see the coverage box) — checkpoints that
// are not yet observable show "pending", never a fabricated rate.

import { connection } from "next/server";
import { buildSurvivalSummary } from "@/lib/survival/cohorts";
import { loadRegistry } from "@/lib/survival/registry";
import { readAllSnapshots } from "@/lib/store/local-snapshots";
import { DataBadge, fmtUsd } from "../components/ui-bits";
import type { PoolStatus } from "@/lib/survival/types";

export const instant = false; // allow blocking dynamic render (live registry data)

function statusTone(status: PoolStatus): string {
  if (status === "survived") return "text-positive";
  if (status === "inactive") return "text-warning";
  if (status === "missing") return "text-risk";
  return "text-muted";
}

function fmtRate(rate: number | null): string {
  return rate === null ? "n/a" : `${rate.toFixed(1)}%`;
}

function fmtAge(createdOn: string | null, now: Date): string {
  if (!createdOn) return "unknown";
  const days = (now.getTime() - new Date(createdOn).getTime()) / 86_400_000;
  if (days < 1) return `${Math.max(0, Math.round(days * 24))}h`;
  return `${days.toFixed(1)}d`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" });
}

export default async function SurvivalPage() {
  await connection();
  const now = new Date();
  const registry = await loadRegistry();
  const records = Object.values(registry).sort((a, b) =>
    b.firstSeenAt.localeCompare(a.firstSeenAt),
  );
  const snapshots = await readAllSnapshots();
  const summary = buildSurvivalSummary(records, snapshots, { now });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Liquidity Survival</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Which Solana pools are still alive — and which faded? A pool survives
            when its latest snapshot holds at least ${summary.survivalThresholdUsd.toLocaleString()} reserve
            and still shows activity. Survival is measured per age cohort (1 / 7 / 30 days
            from launch), never from a history PoolSignal did not observe.
          </p>
        </div>
        <DataBadge kind="live" source="poolsignal:survival" fetchedAt={summary.generatedAt} />
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Pools tracked" value={String(summary.dataCoverage.poolsTracked)} />
        <Stat label="Snapshots collected" value={String(summary.dataCoverage.snapshotsTotal)} />
        <Stat
          label="Observation started"
          value={summary.observationStartedAt ? summary.observationStartedAt.slice(0, 10) : "—"}
        />
        <Stat
          label="Newest snapshot"
          value={summary.dataCoverage.newestSnapshotAt ? fmtTime(summary.dataCoverage.newestSnapshotAt) : "—"}
        />
      </section>

      {summary.dataCoverage.poolsTracked === 0 ? (
        <div className="rounded border border-dashed border-white/15 bg-surface p-6 text-sm text-muted">
          <h2 className="mb-1 font-semibold text-text">No cohorts yet — collection just started</h2>
          <p>
            No pools have been tracked yet. Run the snapshot collector
            (<span className="font-mono text-text">npm run collect:snapshots</span>) or trigger
            <span className="font-mono text-text"> POST /api/v1/jobs/snapshot</span> and cohorts will
            appear here. The 7-day and 30-day checkpoints need prospective observation — they
            cannot be backfilled from a history PoolSignal never collected.
          </p>
        </div>
      ) : (
        <>
          <section>
            <h2 className="mb-2 text-lg font-semibold">Survival by pool age</h2>
            <div className="overflow-x-auto rounded border border-white/10 bg-surface">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Age bucket</th>
                    <th className="px-3 py-2 text-right">Pools</th>
                    <th className="px-3 py-2 text-right">Survived</th>
                    <th className="px-3 py-2 text-right">Inactive</th>
                    <th className="px-3 py-2 text-right">Insufficient</th>
                    <th className="px-3 py-2 text-right">Missing</th>
                    <th className="px-3 py-2 text-right">Survival rate</th>
                    <th className="px-3 py-2 text-right">Median reserve</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.ageBuckets.map((b) => (
                    <tr key={b.bucket} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                      <td className="px-3 py-2 font-medium">{b.bucket}</td>
                      <td className="px-3 py-2 text-right font-mono">{b.total}</td>
                      <td className="px-3 py-2 text-right font-mono text-positive">{b.survived}</td>
                      <td className="px-3 py-2 text-right font-mono text-warning">{b.inactive}</td>
                      <td className="px-3 py-2 text-right font-mono text-muted">{b.insufficient}</td>
                      <td className="px-3 py-2 text-right font-mono text-risk">{b.missing}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold">{fmtRate(b.survivalRate)}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtUsd(b.medianReserveUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-xs text-muted">
              Survival rate = survived ÷ (survived + inactive). Pools with insufficient or
              missing data are counted separately and never dilute the rate.
            </p>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">Survival by DEX / launchpad</h2>
            {summary.byDex.length === 0 ? (
              <EmptyBox text="No DEX breakdown yet — no tracked pools with a known DEX." />
            ) : (
              <div className="overflow-x-auto rounded border border-white/10 bg-surface">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
                      <th className="px-3 py-2">DEX</th>
                      <th className="px-3 py-2 text-right">Pools</th>
                      <th className="px-3 py-2 text-right">Survived</th>
                      <th className="px-3 py-2 text-right">Inactive</th>
                      <th className="px-3 py-2 text-right">Missing</th>
                      <th className="px-3 py-2 text-right">Survival rate</th>
                      <th className="px-3 py-2 text-right">Median reserve</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byDex.map((d) => (
                      <tr key={d.dexId} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                        <td className="px-3 py-2 font-mono font-medium">{d.dexId}</td>
                        <td className="px-3 py-2 text-right font-mono">{d.total}</td>
                        <td className="px-3 py-2 text-right font-mono text-positive">{d.survived}</td>
                        <td className="px-3 py-2 text-right font-mono text-warning">{d.inactive}</td>
                        <td className="px-3 py-2 text-right font-mono text-risk">{d.missing}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{fmtRate(d.survivalRate)}</td>
                        <td className="px-3 py-2 text-right font-mono">{fmtUsd(d.medianReserveUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">Creation cohorts — 1 / 7 / 30-day checkpoints</h2>
            {summary.creationCohorts.length === 0 ? (
              <EmptyBox text="No creation cohorts yet — tracked pools have no known creation date." />
            ) : (
              <div className="space-y-3">
                {summary.creationCohorts.map((c) => (
                  <div key={c.cohortDate} className="rounded border border-white/10 bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold">
                        Launched {c.cohortDate} <span className="text-muted">· {c.total} pools</span>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-xs ${
                          c.cohortKind === "full-observation"
                            ? "bg-positive/15 text-positive"
                            : "bg-warning/15 text-warning"
                        }`}
                      >
                        {c.cohortKind === "full-observation" ? "FULL OBSERVATION" : "PROSPECTIVE COHORT"}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
                      {(
                        [
                          ["Day 1", c.checkpoints.day1],
                          ["Day 7", c.checkpoints.day7],
                          ["Day 30", c.checkpoints.day30],
                        ] as const
                      ).map(([label, cp]) => (
                        <div key={label} className="rounded border border-white/10 bg-bg p-3">
                          <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
                          <div className="mt-1 font-mono text-lg font-bold">
                            {cp.maturity === "pending" ? (
                              <span className="text-muted">pending</span>
                            ) : (
                              fmtRate(cp.survivalRate)
                            )}
                          </div>
                          <div className="mt-1 text-xs text-muted">
                            {cp.maturity === "pending"
                              ? "Not yet observable — cohort is younger than this checkpoint."
                              : `${cp.survived} survived · ${cp.inactive} inactive · ${cp.insufficient} insufficient data`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">Tracked pools</h2>
            <div className="overflow-x-auto rounded border border-white/10 bg-surface">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Pool</th>
                    <th className="px-3 py-2 text-right">Age</th>
                    <th className="px-3 py-2 text-right">Reserve</th>
                    <th className="px-3 py-2 text-right">Snapshots</th>
                    <th className="px-3 py-2 text-right">Last seen</th>
                    <th className="px-3 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.address} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                      <td className="px-3 py-2">
                        <a href={`/discover?pool=${r.address}`} className="font-medium text-primary hover:underline">
                          {r.name}
                        </a>
                        <span className="block font-mono text-[11px] text-muted">
                          {r.dexId} · {r.address.slice(0, 8)}…{r.address.slice(-4)} · {r.cohortKind}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{fmtAge(r.createdOn, now)}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmtUsd(r.latestReserveUsd)}</td>
                      <td className="px-3 py-2 text-right font-mono">{r.snapshotCount}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs">
                        {r.lastSnapshotAt ? fmtTime(r.lastSnapshotAt) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <a
                          href={`/api/v1/pools/${r.address}/history`}
                          className={`font-mono font-semibold hover:underline ${statusTone(r.status)}`}
                          title={r.statusReason ?? ""}
                        >
                          {r.status}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 text-xs text-muted">
              Click a status to open that pool&apos;s snapshot history (JSON). &ldquo;Missing&rdquo; means
              the pool was not detected in the last 48h — inactive, delisted, or migrated — not
              evidence of a rug pull.
            </p>
          </section>
        </>
      )}

      <section className="rounded border border-white/10 bg-surface p-4 text-sm text-muted">
        <h2 className="mb-1 font-semibold text-text">About this data</h2>
        <p>{summary.note}</p>
        <p className="mt-2">
          Collection: discovery every 2 minutes (megafilter, newest pools), pool snapshots
          every 5 minutes (tracked details, capped per run), last-trade timestamps on a
          rotating subset. Runs are triggered by <span className="font-mono text-text">npm run collect:snapshots</span> or
          <span className="font-mono text-text"> POST /api/v1/jobs/snapshot</span>. Every snapshot
          carries its CoinGecko source endpoint and fetch time.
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

function EmptyBox({ text }: { text: string }) {
  return (
    <div className="rounded border border-dashed border-white/15 bg-surface p-6 text-center text-sm text-muted">
      {text}
    </div>
  );
}
