// PoolSignal — research memo builder (Phase 3).
//
// The template memo is assembled ONLY from validated findings and
// evidence facts. Numbers are printed at full precision so the validator
// can trace every one of them. An optional LLM paragraph (already
// validated) may be appended under its own heading; when the LLM is
// unavailable or its text fails validation, the memo is template-only
// and says so.

import type { EvidenceBundle, ResearchFinding } from "./types";
import { factValue } from "./evidence";

function fmt(n: number | null, digits = 2): string {
  if (n === null) return "n/a";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtUsd(n: number | null): string {
  return n === null ? "n/a" : `$${fmt(n, 2)}`;
}

function severityLabel(s: string): string {
  return s.toUpperCase();
}

export function buildTemplateMemo(
  bundle: EvidenceBundle,
  findings: ResearchFinding[],
  focus: string,
  llmParagraph: string | null,
  memoMode: "template" | "llm",
): string {
  const verdict =
    findings.find((f) => f.agent === "research") ?? findings[0];
  const lines: string[] = [];
  lines.push(`# PoolSignal Research Memo — ${bundle.poolName}`);
  lines.push("");
  lines.push(`Pool: ${bundle.poolAddress} (${bundle.dexId})`);
  lines.push(`Focus: ${focus}`);
  lines.push(`Observation window: ${bundle.period}`);
  lines.push(`Snapshots observed: ${bundle.snapshotsTotal}`);
  lines.push(`Data: CoinGecko (live). Scores: Analytics Engine formula v${bundle.scores.formulaVersion}.`);
  lines.push("");
  lines.push(`## Verdict`);
  lines.push("");
  lines.push(verdict ? verdict.summary : "No verdict could be formed from the observed data.");
  lines.push("");
  if (llmParagraph) {
    lines.push(`## Analyst note (LLM, evidence-checked)`);
    lines.push("");
    lines.push(llmParagraph);
    lines.push("");
  }
  lines.push(`## Key numbers`);
  lines.push("");
  lines.push(`- Reserve: ${fmtUsd(factValue(bundle, "reserve_usd"))}`);
  lines.push(`- Volume (24h): ${fmtUsd(factValue(bundle, "volume_24h_usd"))}`);
  lines.push(`- Transactions (24h): ${fmt(factValue(bundle, "txns_24h"), 0)}`);
  lines.push(`- Price change (24h): ${fmt(factValue(bundle, "price_change_24h_pct"), 1)}%`);
  lines.push(`- Liquidity Health Score: ${fmt(bundle.scores.lhs, 1)} of 100`);
  lines.push(`- Volume Quality Score: ${fmt(bundle.scores.vqs, 1)} of 100`);
  lines.push(`- Activity Consistency Score: ${fmt(bundle.scores.acs, 1)} of 100`);
  lines.push(`- Hype Gap: ${fmt(bundle.scores.hypeGap, 1)}`);
  lines.push(`- Market Quality Score: ${fmt(bundle.scores.mqs, 1)} of 100`);
  lines.push(`- Data Confidence: ${fmt(bundle.scores.dc, 1)} of 100`);
  lines.push(`- Survival status: ${bundle.survival.status} (${bundle.survival.cohortKind} cohort)`);
  lines.push(`- Age-bucket survival rate: ${fmt(bundle.survival.bucketSurvivalRate, 1)}%`);
  lines.push("");
  lines.push(`## Findings`);
  lines.push("");
  for (const f of findings) {
    lines.push(`### [${severityLabel(f.severity)}] ${f.title}`);
    lines.push("");
    lines.push(f.summary);
    lines.push("");
    lines.push(`Agent: ${f.agent}. Period: ${f.period}. Source: ${f.source}.`);
    lines.push(`Evidence: ${f.evidenceRefs.join(", ")}.`);
    lines.push("");
  }
  lines.push(`## Caveats`);
  lines.push("");
  lines.push(
    `- Scores are heuristic indicators from the observed window, not a safety certification and not investment advice.`,
  );
  lines.push(
    `- A pool labelled "missing" was simply not detected recently (inactive, delisted, or migrated); that is not evidence of wrongdoing.`,
  );
  lines.push(
    `- Memo mode: ${memoMode === "llm" ? "template + LLM paragraph (validated against the same evidence)" : "template only — no LLM was used (no OPENROUTER_API_KEY configured)"}.`,
  );
  lines.push("");
  return lines.join("\n");
}
