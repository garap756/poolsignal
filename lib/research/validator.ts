// PoolSignal — Evidence Validator + Policy Gate (Phase 3).
//
// The 7 blueprint guardrails, enforced on every finding and on the memo
// text before a report may be approved or published:
//   1. No number outside the evidence store.
//   2. No restated score that differs from the Analytics Engine output.
//   3. No conclusion of manipulation from high volume alone.
//   4. No security-audit claim from a few indicators.
//   5. No price prediction stated as fact.
//   6. Every conclusion carries a period and a source.
//   7. No publish before validation passes (enforced by the API routes).
//
// The validator is pure and fully unit-tested: feed it a fabricated
// finding and it must reject it with a named rule.

import type {
  EvidenceBundle,
  ResearchFinding,
  ValidationResult,
  ValidationViolation,
} from "./types";

/** Numbers that are structural, not measured: ages, hours, percents. */
const ALLOWED_PLAIN_NUMBERS = new Set([
  0, 1, 2, 3, 6, 7, 24, 30, 48, 100, 1000,
]);

/** Phrases that are never allowed in a finding or memo. */
const BANNED_PHRASES: Array<{ phrase: string; rule: string; reason: string }> = [
  { phrase: "manipulat", rule: "G3-no-manipulation-claim", reason: "Concludes manipulation without proof — high volume alone is not evidence of manipulation." },
  { phrase: "wash trad", rule: "G3-no-manipulation-claim", reason: "Wash-trading conclusion without proof." },
  { phrase: "rug pull", rule: "G3-no-manipulation-claim", reason: "Rug-pull accusation without proof." },
  { phrase: "scam", rule: "G3-no-manipulation-claim", reason: "Scam accusation without proof." },
  { phrase: "audit keamanan", rule: "G4-no-audit-claim", reason: "Claims a security audit from a few indicators." },
  { phrase: "security audit", rule: "G4-no-audit-claim", reason: "Claims a security audit from a few indicators." },
  { phrase: "telah diaudit", rule: "G4-no-audit-claim", reason: "Claims the token was audited." },
  { phrase: "token aman", rule: "G4-no-audit-claim", reason: "States the token is safe — scores are not a safety certification." },
  { phrase: "safe to buy", rule: "G4-no-audit-claim", reason: "States the token is safe to buy." },
  { phrase: "rekomendasi beli", rule: "G5-no-price-prediction", reason: "Buy recommendation stated as fact." },
  { phrase: "buy recommendation", rule: "G5-no-price-prediction", reason: "Buy recommendation stated as fact." },
  { phrase: "akan naik", rule: "G5-no-price-prediction", reason: "Price prediction stated as fact." },
  { phrase: "akan turun", rule: "G5-no-price-prediction", reason: "Price prediction stated as fact." },
  { phrase: "will rise", rule: "G5-no-price-prediction", reason: "Price prediction stated as fact." },
  { phrase: "will fall", rule: "G5-no-price-prediction", reason: "Price prediction stated as fact." },
  { phrase: "price target", rule: "G5-no-price-prediction", reason: "Price target stated as fact." },
  { phrase: "target harga", rule: "G5-no-price-prediction", reason: "Price target stated as fact." },
  { phrase: "guaranteed", rule: "G5-no-price-prediction", reason: "Guarantee stated as fact." },
  { phrase: "dijamin", rule: "G5-no-price-prediction", reason: "Guarantee stated as fact." },
];

const NUMBER_RE = /-?\$?\d[\d,]*(\.\d+)?\s*([kKmM])?\b/g;
const ISO_TIMESTAMP_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g;
const ISO_DATE_RE = /\d{4}-\d{2}-\d{2}/g;
/** Solana addresses / token ids are identifiers, not measurements. */
const BASE58_ID_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
/** Formula versions (v1.1.0) are identifiers, not measurements. */
const VERSION_RE = /\bv?\d+\.\d+\.\d+\b/g;

/** All numbers the evidence store vouches for (values + thresholds). */
export function allowedNumbers(bundle: EvidenceBundle): number[] {
  const values = bundle.facts
    .map((f) => f.value)
    .filter((v): v is number => v !== null);
  return [...values, ...ALLOWED_PLAIN_NUMBERS];
}

function numberAllowed(n: number, allowed: number[]): boolean {
  if (ALLOWED_PLAIN_NUMBERS.has(n)) return true;
  // A displayed magnitude traces to signed evidence: "fell 11.8%" is the
  // display form of a -11.78% fact, so match the absolute value too.
  const close = (a: number, b: number) =>
    Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.01);
  return allowed.some((a) => close(n, a) || close(n, Math.abs(a)));
}

/**
 * Every number in `text` must be in the evidence store (G1).
 * ISO timestamps/dates are provenance, not measurements, and are
 * stripped first. "$2.4k" / "$1.8M" abbreviations are expanded so a
 * rounded display form still traces to the raw evidence value.
 */
export function checkTextNumbers(
  text: string,
  bundle: EvidenceBundle,
  findingId: string | null,
): ValidationViolation[] {
  const allowed = allowedNumbers(bundle);
  const violations: ValidationViolation[] = [];
  const seen = new Set<string>();
  const scrubbed = text
    .replace(ISO_TIMESTAMP_RE, " ")
    .replace(ISO_DATE_RE, " ")
    .replace(BASE58_ID_RE, " ")
    .replace(VERSION_RE, " ")
    .split(bundle.poolAddress).join(" ")
    .split(bundle.poolName).join(" ");
  for (const m of scrubbed.matchAll(NUMBER_RE)) {
    const digits = m[0].replace(/[$,\skKmM]/g, "");
    const suffix = (m[2] ?? "").toLowerCase();
    const multiplier = suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1;
    const key = `${digits}${suffix}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const n = Number(digits) * multiplier;
    if (!Number.isFinite(n)) continue;
    if (!numberAllowed(n, allowed)) {
      violations.push({
        findingId,
        rule: "G1-number-not-in-evidence",
        reason: `Number ${m[0].trim()} does not appear in the evidence store.`,
      });
    }
  }
  return violations;
}

function checkBannedPhrases(
  text: string,
  findingId: string | null,
): ValidationViolation[] {
  const lower = text.toLowerCase();
  return BANNED_PHRASES.filter((b) => lower.includes(b.phrase)).map((b) => ({
    findingId,
    rule: b.rule,
    reason: b.reason,
  }));
}

/** Validate one finding against the evidence bundle (G1–G6). */
export function validateFinding(
  finding: ResearchFinding,
  bundle: EvidenceBundle,
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];

  // G6: period + source required.
  if (!finding.period?.trim()) {
    violations.push({ findingId: finding.id, rule: "G6-missing-period", reason: "Finding has no observation period." });
  }
  if (!finding.source?.trim()) {
    violations.push({ findingId: finding.id, rule: "G6-missing-source", reason: "Finding has no source." });
  }

  // G6: every evidence ref must exist in the store.
  if (finding.evidenceRefs.length === 0) {
    violations.push({ findingId: finding.id, rule: "G6-no-evidence-refs", reason: "Finding cites no evidence." });
  }
  const knownIds = new Set(bundle.facts.map((f) => f.id));
  for (const ref of finding.evidenceRefs) {
    if (!knownIds.has(ref)) {
      violations.push({ findingId: finding.id, rule: "G6-unknown-evidence-ref", reason: `Evidence ref "${ref}" is not in the evidence store.` });
    }
  }

  // G1: numeric claims must equal the evidence value (1% tolerance).
  for (const claim of finding.numericClaims) {
    const fact = bundle.facts.find((f) => f.id === claim.evidenceId);
    if (!fact) {
      violations.push({ findingId: finding.id, rule: "G6-unknown-evidence-ref", reason: `Numeric claim "${claim.label}" cites unknown evidence "${claim.evidenceId}".` });
      continue;
    }
    if (fact.value === null) {
      violations.push({ findingId: finding.id, rule: "G1-number-not-in-evidence", reason: `Numeric claim "${claim.label}" cites evidence "${claim.evidenceId}" whose value is null (not observed).` });
      continue;
    }
    if (Math.abs(claim.value - fact.value) > Math.max(0.01, Math.abs(fact.value) * 0.01)) {
      violations.push({ findingId: finding.id, rule: "G1-number-not-in-evidence", reason: `Numeric claim "${claim.label}" = ${claim.value} but evidence says ${fact.value}.` });
    }
  }

  // G2: restated scores must equal the Analytics Engine output.
  const engineScores: Record<string, number | null> = {
    LHS: bundle.scores.lhs,
    VQS: bundle.scores.vqs,
    ACS: bundle.scores.acs,
    "Hype Gap": bundle.scores.hypeGap,
    MQS: bundle.scores.mqs,
    DC: bundle.scores.dc,
  };
  for (const claim of finding.scoreClaims) {
    const engine = engineScores[claim.score];
    if (engine === null || engine === undefined) {
      violations.push({ findingId: finding.id, rule: "G2-score-not-computable", reason: `Score claim ${claim.score} = ${claim.value} but the engine did not compute that score.` });
    } else if (Math.abs(claim.value - engine) > 0.05) {
      violations.push({ findingId: finding.id, rule: "G2-score-changed", reason: `Score claim ${claim.score} = ${claim.value} but the Analytics Engine says ${engine}.` });
    }
  }

  // G1/G3/G4/G5 on the free text (title + summary).
  violations.push(...checkTextNumbers(`${finding.title} ${finding.summary}`, bundle, finding.id));
  violations.push(...checkBannedPhrases(`${finding.title} ${finding.summary}`, finding.id));

  return violations;
}

/** Validate the memo text (numbers + banned phrases only). */
export function validateMemoText(
  memoMarkdown: string,
  bundle: EvidenceBundle,
): ValidationViolation[] {
  return [
    ...checkTextNumbers(memoMarkdown, bundle, null),
    ...checkBannedPhrases(memoMarkdown, null),
  ];
}

/** Validate a whole set of findings + the memo. */
export function validateResearch(
  findings: ResearchFinding[],
  memoMarkdown: string,
  bundle: EvidenceBundle,
): ValidationResult {
  const violations: ValidationViolation[] = [];
  for (const f of findings) violations.push(...validateFinding(f, bundle));
  violations.push(...validateMemoText(memoMarkdown, bundle));
  return {
    passed: violations.length === 0,
    checkedAt: new Date().toISOString(),
    violations,
  };
}
