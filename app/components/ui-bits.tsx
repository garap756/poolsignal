// Shared UI bits for Phase 1 pages (server components, no client JS).

export function fmtUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

export function fmtPct(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

export function fmtScore(n: number | null | undefined): string {
  if (n === null || n === undefined) return "n/a";
  return n.toFixed(1);
}

export function scoreTone(n: number | null | undefined): string {
  if (n === null || n === undefined) return "text-muted";
  if (n >= 70) return "text-positive";
  if (n >= 40) return "text-warning";
  return "text-risk";
}

export function DataBadge({ kind, source, fetchedAt }: { kind: "live" | "mock"; source: string; fetchedAt: string }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded px-2 py-1 font-mono text-xs ${
        kind === "live" ? "bg-positive/15 text-positive" : "bg-warning/15 text-warning"
      }`}
    >
      {kind === "live" ? "● LIVE" : "● MOCK DATA"}
      <span className="text-muted">· {source}</span>
      <span className="text-muted">· {new Date(fetchedAt).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" })} WIB</span>
    </span>
  );
}

export function ScoreCell({ value, label, title }: { value: number | null | undefined; label: string; title?: string }) {
  return (
    <td className="px-3 py-2 text-right" title={title ?? (value === null || value === undefined ? "insufficient data" : undefined)}>
      <span className={`font-mono font-semibold ${scoreTone(value)}`}>{fmtScore(value)}</span>
      <span className="block text-[10px] uppercase tracking-wide text-muted">{label}</span>
    </td>
  );
}
