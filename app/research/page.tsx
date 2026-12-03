// PoolSignal — AI Research Lab (/research).
// Generate evidence-based research memos for a pool: six agents read
// only the evidence store, every claim is validated, and a report can
// only be published after approval + a passed validation.

import { connection } from "next/server";
import { loadReports } from "@/lib/research/store";
import { toSummary } from "@/lib/research/types";
import ResearchLab from "./ResearchLab";

export const instant = false; // allow blocking dynamic render (live report list)

export default async function ResearchPage() {
  await connection();
  const reports = await loadReports();
  const summaries = reports.map(toSummary);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Research Lab</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Six agents — market, liquidity, risk, narrative, research, media — read only
          the evidence store (snapshots, scores, survival). Every number is traced to
          its source, and no report publishes before its validation passes.
        </p>
      </div>
      <ResearchLab />
      {summaries.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Past reports</h2>
          <div className="overflow-x-auto rounded border border-white/10 bg-surface">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-3 py-2">Pool</th>
                  <th className="px-3 py-2">Focus</th>
                  <th className="px-3 py-2 text-right">Findings</th>
                  <th className="px-3 py-2 text-right">Validation</th>
                  <th className="px-3 py-2 text-right">Memo</th>
                  <th className="px-3 py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((r) => (
                  <tr key={r.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <a href={`/api/v1/reports/${r.id}`} className="font-medium text-primary hover:underline">
                        {r.poolName}
                      </a>
                      <span className="block font-mono text-[11px] text-muted">{r.id.slice(0, 8)}…</span>
                    </td>
                    <td className="px-3 py-2">{r.focus}</td>
                    <td className="px-3 py-2 text-right font-mono">{r.findingsTotal}</td>
                    <td className={`px-3 py-2 text-right font-mono ${r.validationPassed ? "text-positive" : "text-risk"}`}>
                      {r.validationPassed ? "passed" : "failed"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{r.memoMode}</td>
                    <td className="px-3 py-2 text-right font-mono">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
