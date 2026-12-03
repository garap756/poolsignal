// PoolSignal — research orchestrator (Phase 3).
//
// Pipeline: build evidence → run the 6 agents → optional LLM paragraph
// (validated, discarded on failure) → build memo → validate everything
// → save a draft report. The orchestrator never publishes: publish is
// a separate, gated step (approved + validation passed).

import { randomUUID } from "node:crypto";
import {
  liquidityAgent,
  marketAgent,
  mediaAgent,
  narrativeAgent,
  researchAgent,
  riskAgent,
} from "./agents";
import { buildEvidenceBundle } from "./evidence";
import { draftNarrativeWithLlm } from "./llm";
import { buildTemplateMemo } from "./memo";
import type { ResearchReport } from "./types";
import { validateMemoText, validateResearch } from "./validator";
import { saveReportWithEvidence } from "./store";

export const RESEARCH_FOCUS = ["overview", "liquidity", "survival", "risk"] as const;
export type ResearchFocus = (typeof RESEARCH_FOCUS)[number];

export function normalizeFocus(value: unknown): ResearchFocus {
  if (typeof value === "string" && (RESEARCH_FOCUS as readonly string[]).includes(value)) {
    return value as ResearchFocus;
  }
  return "overview";
}

/**
 * Run the full research pipeline for one pool and save the draft report.
 * Focus only selects which agent findings are emphasised in ordering —
 * it never changes the evidence.
 */
export async function generateResearch(
  address: string,
  focusRaw: unknown,
): Promise<ResearchReport> {
  const focus = normalizeFocus(focusRaw);
  const bundle = await buildEvidenceBundle(address);

  const market = marketAgent(bundle);
  const liquidity = liquidityAgent(bundle);
  const risk = riskAgent(bundle);
  const narrative = narrativeAgent(bundle);
  const verdict = researchAgent(bundle);
  const ordered =
    focus === "liquidity"
      ? [...liquidity, ...market, ...risk, ...narrative, ...verdict]
      : focus === "risk"
        ? [...risk, ...liquidity, ...market, ...narrative, ...verdict]
        : focus === "survival"
          ? [...narrative, ...liquidity, ...market, ...risk, ...verdict]
          : [...market, ...liquidity, ...risk, ...narrative, ...verdict];
  const shareCard = mediaAgent(bundle, verdict[0]);

  // Optional LLM paragraph, drafted from the validated findings only.
  let llmParagraph: string | null = null;
  let llmInfo: ResearchReport["llm"] = {
    mode: "unavailable",
    model: null,
    reason: "LLM not attempted",
  };
  const findingsText = ordered
    .map((f) => `[${f.severity}] ${f.title}: ${f.summary}`)
    .join("\n");
  const llm = await draftNarrativeWithLlm(findingsText);
  if (llm.mode === "llm") {
    const llmViolations = validateMemoText(llm.text, bundle);
    if (llmViolations.length === 0) {
      llmParagraph = llm.text;
      llmInfo = { mode: "llm", model: llm.model, reason: null };
    } else {
      llmInfo = {
        mode: "unavailable",
        model: llm.model,
        reason: `LLM draft failed evidence validation (${llmViolations.length} violation(s)) — discarded, template memo used`,
      };
    }
  } else {
    llmInfo = { mode: "unavailable", model: null, reason: llm.reason };
  }

  const memoMode = llmParagraph ? "llm" : "template";
  const memoMarkdown = buildTemplateMemo(
    bundle,
    ordered,
    focus,
    llmParagraph,
    memoMode,
  );
  const validation = validateResearch(ordered, memoMarkdown, bundle);

  const now = new Date().toISOString();
  const report: ResearchReport = {
    id: randomUUID(),
    poolAddress: bundle.poolAddress,
    poolName: bundle.poolName,
    createdAt: now,
    focus,
    findings: ordered,
    memoMarkdown,
    memoMode,
    validationPassed: validation.passed,
    formulaVersion: bundle.scores.formulaVersion,
    status: "draft",
    updatedAt: now,
    publishedAt: null,
    validation,
    llm: llmInfo,
    shareCard,
    proof: null,
  };
  await saveReportWithEvidence(report, bundle.facts);
  return report;
}
