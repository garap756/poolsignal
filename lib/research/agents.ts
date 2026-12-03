// PoolSignal — research agents (Phase 3).
//
// Six lightweight agents. Each is a pure function of the evidence bundle:
// it may ONLY state numbers that are evidence facts (via numericClaims
// bound to evidence ids) and may NEVER invent a number, restate a score
// from anywhere except the Analytics Engine, or conclude manipulation,
// safety, or a price prediction. The validator enforces all of that
// after the fact — these agents are written to pass by construction.

import type { EvidenceBundle, ResearchFinding, ShareCard } from "./types";
import { factSource, factValue } from "./evidence";

function fmt(n: number | null, digits = 2): string {
  if (n === null) return "n/a";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Full-precision USD for text the validator scans (no k/M abbreviations). */
function fmtUsd(n: number | null): string {
  if (n === null) return "n/a";
  return `$${fmt(n, 2)}`;
}

function base(
  agent: ResearchFinding["agent"],
  id: string,
  title: string,
  summary: string,
  severity: ResearchFinding["severity"],
  evidenceRefs: string[],
  bundle: EvidenceBundle,
): ResearchFinding {
  return {
    id,
    agent,
    title,
    summary,
    severity,
    evidenceRefs,
    numericClaims: evidenceRefs
      .map((ref) => {
        const value = factValue(bundle, ref);
        return value === null
          ? null
          : { label: ref, value, evidenceId: ref };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null),
    scoreClaims: [],
    period: bundle.period,
    source: evidenceRefs.map((r) => factSource(bundle, r)).join("; "),
  };
}

/** Market Agent: price and volume movement in the last 24h. */
export function marketAgent(bundle: EvidenceBundle): ResearchFinding[] {
  const out: ResearchFinding[] = [];
  const priceChange = factValue(bundle, "price_change_24h_pct");
  const volume = factValue(bundle, "volume_24h_usd");
  const txns = factValue(bundle, "txns_24h");

  if (priceChange === null) {
    out.push(
      base(
        "market",
        "market-price-unknown",
        "Price movement unknown — 24h change not reported",
        "CoinGecko did not report a 24h price change for this pool in the observed window, so no momentum reading is possible.",
        "info",
        ["price_change_24h_pct"],
        bundle,
      ),
    );
  } else {
    const dir = priceChange > 0 ? "rose" : priceChange < 0 ? "fell" : "was flat";
    const mag = Math.abs(priceChange);
    out.push(
      base(
        "market",
        "market-price-24h",
        `Price ${dir} ${fmt(mag, 1)}% in the last 24h`,
        `The base token price ${dir} ${fmt(mag, 1)}% over the last 24 hours. Volume in the same window was ${volume === null ? "not reported" : fmtUsd(volume)} across ${txns === null ? "an unreported number of" : fmt(txns, 0)} transactions.`,
        mag >= 50 ? "medium" : "info",
        ["price_change_24h_pct", "volume_24h_usd", "txns_24h"],
        bundle,
      ),
    );
  }
  return out;
}

/** Liquidity Agent: reserve depth, turnover, and the Liquidity Health Score. */
export function liquidityAgent(bundle: EvidenceBundle): ResearchFinding[] {
  const out: ResearchFinding[] = [];
  const reserve = factValue(bundle, "reserve_usd");
  const threshold = factValue(bundle, "survival_threshold_usd");
  const lhs = bundle.scores.lhs;
  const turnover = factValue(bundle, "turnover_24h");

  if (reserve === null) {
    out.push(
      base(
        "liquidity",
        "liquidity-reserve-unknown",
        "Reserve unknown — liquidity cannot be confirmed",
        "CoinGecko did not report a reserve for this pool, so liquidity depth cannot be confirmed from the observed data.",
        "medium",
        ["reserve_usd"],
        bundle,
      ),
    );
  } else if (threshold !== null && reserve < threshold) {
    const f = base(
      "liquidity",
      "liquidity-thin-reserve",
      `Thin reserve: ${fmtUsd(reserve)} is below the ${fmtUsd(threshold)} survival threshold`,
      `The pool holds ${fmtUsd(reserve)} in reserve, below the ${fmtUsd(threshold)} survival threshold PoolSignal uses to call a pool alive. Turnover in the last 24h was ${turnover === null ? "not computable" : fmt(turnover, 2) + "x"}.`,
      "medium",
      ["reserve_usd", "survival_threshold_usd", "turnover_24h"],
      bundle,
    );
    out.push(f);
  } else {
    const f = base(
      "liquidity",
      "liquidity-reserve-ok",
      `Reserve ${fmtUsd(reserve)} meets the survival threshold`,
      `The pool holds ${fmtUsd(reserve)} in reserve, at or above the ${fmtUsd(threshold ?? 0)} survival threshold. Turnover in the last 24h was ${turnover === null ? "not computable" : fmt(turnover, 2) + "x"}.`,
      "info",
      ["reserve_usd", "survival_threshold_usd", "turnover_24h"],
      bundle,
    );
    out.push(f);
  }

  const lhsFinding = base(
    "liquidity",
    "liquidity-lhs",
    lhs === null
      ? "Liquidity Health Score not computable — inputs missing"
      : `Liquidity Health Score ${fmt(lhs, 1)} of 100`,
    lhs === null
      ? "The Liquidity Health Score could not be computed because one or more of its inputs (reserve, price change, pool age, reserve change) were missing in the observed window."
      : `The Analytics Engine (formula v${bundle.scores.formulaVersion}) rates this pool's liquidity health at ${fmt(lhs, 1)} of 100, from reserve adequacy, liquidity consistency, activity support, and data confidence.`,
    lhs !== null && lhs < 40 ? "medium" : "info",
    ["lhs"],
    bundle,
  );
  lhsFinding.scoreClaims = lhs === null ? [] : [{ score: "LHS", value: lhs }];
  out.push(lhsFinding);
  return out;
}

/** Risk Agent: data gaps and thin-activity risk. Never an audit, never "safe". */
export function riskAgent(bundle: EvidenceBundle): ResearchFinding[] {
  const out: ResearchFinding[] = [];
  const dc = bundle.scores.dc;
  const ohlcv = factValue(bundle, "ohlcv_points");
  const status = bundle.survival.status;

  if (dc !== null && dc < 50) {
    out.push(
      base(
        "risk",
        "risk-low-confidence",
        `Low data confidence (${fmt(dc, 0)} of 100) — read the other findings with care`,
        `Data Confidence is ${fmt(dc, 0)} of 100, which means fields are missing or the data is stale in the observed window. Conclusions drawn from this pool's numbers carry that uncertainty.`,
        "medium",
        ["dc"],
        bundle,
      ),
    );
  }
  if (ohlcv !== null && ohlcv < 6) {
    const f = base(
      "risk",
      "risk-thin-history",
      `Only ${fmt(ohlcv, 0)} of 24 hourly price points available`,
      `Only ${fmt(ohlcv, 0)} of the 24 requested hourly OHLCV points were available, so activity consistency is measured on a thin history.`,
      "low",
      ["ohlcv_points"],
      bundle,
    );
    out.push(f);
  }
  if (status === "insufficient" || status === "missing") {
    out.push(
      base(
        "risk",
        "risk-status-not-decidable",
        `Pool status is "${status}" — survival cannot be decided from current data`,
        `The pool's survival status is "${status}" (${bundle.survival.statusReason ?? "no reason recorded"}). That is a statement about the data PoolSignal has, not a judgement about the token.`,
        "medium",
        ["snapshot_count", "reserve_usd"],
        bundle,
      ),
    );
  }
  if (out.length === 0) {
    out.push(
      base(
        "risk",
        "risk-no-elevated-indicators",
        "No elevated risk indicators in the observed data",
        "No elevated risk indicator fired in the observed window: data confidence, history coverage, and survival status are all within their normal ranges. This is not a safety certification.",
        "info",
        ["dc", "ohlcv_points", "snapshot_count"],
        bundle,
      ),
    );
  }
  return out;
}

/** Narrative Agent: the pool against its age-bucket and DEX cohorts. */
export function narrativeAgent(bundle: EvidenceBundle): ResearchFinding[] {
  const out: ResearchFinding[] = [];
  const bucketRate = bundle.survival.bucketSurvivalRate;
  const dexRate = bundle.survival.dexSurvivalRate;
  const medianReserve = bundle.survival.medianReserveUsdBucket;
  const reserve = factValue(bundle, "reserve_usd");

  if (bucketRate === null) {
    out.push(
      base(
        "narrative",
        "narrative-cohort-unknown",
        "No cohort comparison yet — age-bucket survival is not decidable",
        `The pool sits in the ${bundle.survival.ageBucket} age bucket, but that bucket has no decidable pools yet, so no cohort survival rate can be quoted.`,
        "info",
        ["bucket_survival_rate"],
        bundle,
      ),
    );
  } else {
    const vsMedian =
      reserve !== null && medianReserve !== null
        ? reserve >= medianReserve
          ? "at or above"
          : "below"
        : null;
    out.push(
      base(
        "narrative",
        "narrative-cohort-context",
        `Age-bucket survival is ${fmt(bucketRate, 1)}%; this pool's reserve is ${vsMedian ?? "uncompared"} the bucket median`,
        `Pools in the ${bundle.survival.ageBucket} age bucket survive at ${fmt(bucketRate, 1)}%. On ${bundle.dexId} the survival rate is ${dexRate === null ? "not yet decidable" : fmt(dexRate, 1) + "%"}. The bucket median reserve is ${medianReserve === null ? "not yet computable" : fmtUsd(medianReserve)}, and this pool holds ${reserve === null ? "an unreported reserve" : fmtUsd(reserve)}.`,
        "info",
        ["bucket_survival_rate", "dex_survival_rate", "bucket_median_reserve_usd", "reserve_usd"],
        bundle,
      ),
    );
  }
  return out;
}

/**
 * Research Agent: the verdict finding, composed ONLY from the other
 * agents' validated numbers. Categories come from the blueprint:
 * Strong / Improving / Weak / High volatility / Insufficient data.
 * The Hype Gap is reported as a gap to investigate, never as proof of
 * manipulation.
 */
export function researchAgent(bundle: EvidenceBundle): ResearchFinding[] {
  const mqs = bundle.scores.mqs;
  const hypeGap = bundle.scores.hypeGap;
  const dc = bundle.scores.dc;
  const status = bundle.survival.status;

  let category: string;
  let severity: ResearchFinding["severity"];
  if (mqs === null || dc === null || dc < 50 || status === "insufficient" || status === "missing") {
    category = "Insufficient data";
    severity = "medium";
  } else if (mqs >= 70) {
    category = "Strong liquidity profile";
    severity = "info";
  } else if (mqs >= 55) {
    category = "Improving market activity";
    severity = "info";
  } else if (mqs >= 40) {
    category = "Weak liquidity confirmation";
    severity = "low";
  } else {
    category = "High volatility / elevated risk indicators";
    severity = "medium";
  }

  const gapNote =
    hypeGap === null
      ? "The Hype Gap could not be computed, so momentum and liquidity confirmation cannot be compared."
      : hypeGap > 20
        ? `The Hype Gap is ${fmt(hypeGap, 1)}: momentum is running ahead of liquidity confirmation, which is a gap to investigate — not evidence of manipulation.`
        : hypeGap < -20
          ? `The Hype Gap is ${fmt(hypeGap, 1)}: liquidity confirmation is running ahead of momentum.`
          : `The Hype Gap is ${fmt(hypeGap, 1)}: momentum and liquidity confirmation are broadly in line.`;

  const f: ResearchFinding = {
    id: "research-verdict",
    agent: "research",
    title: `Verdict: ${category}`,
    summary:
      `This pool reads as "${category}" with a Market Quality Score of ${mqs === null ? "n/a" : fmt(mqs, 1)} of 100. ${gapNote} ` +
      `The pool's survival status is "${status}" (${bundle.survival.cohortKind} cohort, ${bundle.snapshotsTotal} snapshots observed).`,
    severity,
    evidenceRefs: ["mqs", "hype_gap", "dc", "snapshot_count"],
    numericClaims: [
      ...(mqs === null ? [] : [{ label: "mqs", value: mqs, evidenceId: "mqs" }]),
      ...(hypeGap === null
        ? []
        : [{ label: "hype_gap", value: hypeGap, evidenceId: "hype_gap" }]),
      { label: "snapshot_count", value: bundle.snapshotsTotal, evidenceId: "snapshot_count" },
    ],
    scoreClaims: [
      ...(mqs === null ? [] : [{ score: "MQS" as const, value: mqs }]),
      ...(hypeGap === null
        ? []
        : [{ score: "Hype Gap" as const, value: hypeGap }]),
    ],
    period: bundle.period,
    source: "poolsignal:analytics; poolsignal:survival",
  };
  return [f];
}

/**
 * Media Agent: a shareable card built ONLY from the verdict finding.
 * No new numbers, no new claims — it restates the verdict.
 */
export function mediaAgent(
  bundle: EvidenceBundle,
  verdict: ResearchFinding,
): ShareCard {
  const mqs = bundle.scores.mqs;
  const headline = `${bundle.poolName} — ${verdict.title.replace("Verdict: ", "")}`;
  const body =
    `${bundle.poolName} on ${bundle.dexId}: MQS ${mqs === null ? "n/a" : fmt(mqs, 1)}/100, ` +
    `Hype Gap ${bundle.scores.hypeGap === null ? "n/a" : fmt(bundle.scores.hypeGap, 1)}, ` +
    `status "${bundle.survival.status}" over ${bundle.snapshotsTotal} observed snapshots. ` +
    `Full evidence in the PoolSignal report. Data: CoinGecko.`;
  return {
    headline,
    body,
    hashtags: ["PoolSignal", "Solana", "CoinGecko"],
  };
}
