// AI Research Lab (client component).
// Generate a research memo for a pool, inspect every finding against its
// evidence, then approve and publish — publish is refused by the API
// unless validation passed and the report was approved first.

"use client";

import { useState } from "react";
import type { ResearchReport } from "@/lib/research/types";

interface ApiEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
}

const FOCUS_OPTIONS = ["overview", "liquidity", "survival", "risk"] as const;

function severityTone(s: string): string {
  if (s === "high") return "text-risk";
  if (s === "medium") return "text-warning";
  if (s === "low") return "text-muted";
  return "text-positive";
}

export default function ResearchLab() {
  const [address, setAddress] = useState("");
  const [focus, setFocus] = useState<(typeof FOCUS_OPTIONS)[number]>("overview");
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  async function callApi<T>(path: string, method: "POST", body?: unknown): Promise<T> {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as ApiEnvelope<T>;
    if (!res.ok || !json.success || json.data === null) {
      throw new Error(json.error?.message ?? `Request failed (${res.status}).`);
    }
    return json.data;
  }

  async function handleGenerate() {
    setBusy(true);
    setError(null);
    setActionMsg(null);
    setReport(null);
    try {
      const data = await callApi<ResearchReport>("/api/v1/research/generate", "POST", {
        address: address.trim(),
        focus,
      });
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(kind: "approve" | "publish") {
    if (!report) return;
    setBusy(true);
    setError(null);
    setActionMsg(null);
    try {
      const data = await callApi<ResearchReport>(
        `/api/v1/reports/${report.id}/${kind}`,
        "POST",
      );
      setReport(data);
      setActionMsg(kind === "approve" ? "Report approved." : "Report published.");
    } catch (err) {
      setError(err instanceof Error ? err.message : `${kind} failed.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded border border-white/10 bg-surface p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-xs uppercase tracking-wide text-muted">
              Pool address (Solana)
            </span>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. 279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY"
              spellCheck={false}
              className="w-full rounded border border-white/15 bg-bg px-3 py-2 font-mono text-sm"
            />
          </label>
          <label>
            <span className="mb-1 block text-xs uppercase tracking-wide text-muted">Focus</span>
            <select
              value={focus}
              onChange={(e) => setFocus(e.target.value as (typeof FOCUS_OPTIONS)[number])}
              className="rounded border border-white/15 bg-bg px-3 py-2 text-sm"
            >
              {FOCUS_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={handleGenerate}
            disabled={busy || address.trim().length < 32}
            className="rounded bg-primary px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
          >
            {busy ? "Running agents…" : "Generate research"}
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Six agents (market, liquidity, risk, narrative, research, media) read only the
          evidence store — snapshots, scores, survival — and every claim is validated
          against it before the memo is saved.
        </p>
      </section>

      {error && (
        <p className="rounded border border-risk/40 bg-risk/10 p-3 text-sm text-risk">{error}</p>
      )}
      {actionMsg && (
        <p className="rounded border border-positive/40 bg-positive/10 p-3 text-sm text-positive">
          {actionMsg}
        </p>
      )}

      {report && (
        <>
          <section className="rounded border border-white/10 bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{report.poolName}</h2>
                <p className="font-mono text-xs break-all text-muted">{report.poolAddress}</p>
                <p className="mt-1 text-xs text-muted">
                  Report {report.id.slice(0, 8)}… · {report.status} · memo: {report.memoMode}
                  {report.llm?.reason ? ` (${report.llm.reason})` : ""} · created{" "}
                  {new Date(report.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" })} WIB
                </p>
              </div>
              <span
                className={`rounded px-2 py-1 font-mono text-xs ${
                  report.validation.passed
                    ? "bg-positive/15 text-positive"
                    : "bg-risk/15 text-risk"
                }`}
              >
                {report.validation.passed
                  ? "VALIDATION PASSED"
                  : `VALIDATION FAILED (${report.validation.violations.length})`}
              </span>
            </div>

            {!report.validation.passed && (
              <ul className="mt-3 space-y-1 rounded bg-bg p-3 text-xs text-risk">
                {report.validation.violations.map((v, i) => (
                  <li key={i}>
                    <span className="font-mono">{v.rule}</span> — {v.reason}
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => handleAction("approve")}
                disabled={busy || report.status !== "draft" || !report.validation.passed}
                className="rounded bg-primary px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
              >
                Approve
              </button>
              <button
                onClick={() => handleAction("publish")}
                disabled={busy || report.status !== "approved" || !report.validation.passed}
                className="rounded bg-positive px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
              >
                Publish
              </button>
              <a
                href={`/api/v1/reports/${report.id}`}
                className="rounded border border-white/15 px-4 py-2 text-sm text-muted hover:text-text"
              >
                View JSON
              </a>
              {report.status === "published" && (
                <a
                  href="/proof"
                  className="rounded border border-white/15 px-4 py-2 text-sm text-primary hover:underline"
                >
                  Anchor on devnet →
                </a>
              )}
            </div>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">Findings ({report.findings.length})</h2>
            <div className="space-y-3">
              {report.findings.map((f) => (
                <article key={f.id} className="rounded border border-white/10 bg-surface p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-semibold">{f.title}</h3>
                    <span className={`font-mono text-xs ${severityTone(f.severity)}`}>
                      {f.severity.toUpperCase()} · {f.agent}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-muted">{f.summary}</p>
                  <p className="mt-2 break-all font-mono text-[11px] text-muted">
                    Period: {f.period} · Source: {f.source}
                  </p>
                  <p className="mt-1 text-xs">
                    Evidence:{" "}
                    {f.evidenceRefs.map((ref) => (
                      <a
                        key={ref}
                        href={`/api/v1/pools/${report.poolAddress}/history`}
                        className="mr-2 font-mono text-primary hover:underline"
                        title="Open this pool's snapshot history"
                      >
                        {ref}
                      </a>
                    ))}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-semibold">Research memo</h2>
            <pre className="overflow-x-auto whitespace-pre-wrap rounded border border-white/10 bg-surface p-4 font-mono text-xs leading-relaxed">
              {report.memoMarkdown}
            </pre>
          </section>

          {report.shareCard && (
            <section>
              <h2 className="mb-2 text-lg font-semibold">Share card (media agent)</h2>
              <div className="rounded border border-white/10 bg-surface p-4">
                <p className="font-semibold">{report.shareCard.headline}</p>
                <p className="mt-1 text-sm text-muted">{report.shareCard.body}</p>
                <p className="mt-2 font-mono text-xs text-primary">
                  {report.shareCard.hashtags.map((h) => `#${h}`).join(" ")}
                </p>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
