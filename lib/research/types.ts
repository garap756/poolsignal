// PoolSignal — AI Research types (Phase 3).
//
// Every number in a finding MUST trace to the evidence store: a finding
// carries numericClaims (each bound to an evidence id) and the validator
// additionally scans the free text for numbers that are not in evidence.
// A finding without period + source is invalid. Scores are NEVER
// restated from anywhere except the Analytics Engine output.

export type FindingSeverity = "info" | "low" | "medium" | "high";

export type AgentName =
  | "market"
  | "liquidity"
  | "risk"
  | "narrative"
  | "research"
  | "media";

/** One traced numeric fact. Null value = "observed, but missing". */
export interface EvidenceFact {
  id: string;
  label: string;
  /** Numeric value, or null when the source did not provide it. */
  value: number | null;
  unit: string;
  /** CoinGecko endpoint path (or "poolsignal:*" for derived facts). */
  source: string;
  fetchedAt: string;
}

/** Everything the agents are allowed to see. Nothing else. */
export interface EvidenceBundle {
  poolAddress: string;
  poolName: string;
  dexId: string;
  /** Observation window: firstSeenAt -> latest snapshot fetchedAt. */
  period: string;
  periodStart: string | null;
  periodEnd: string | null;
  facts: EvidenceFact[];
  /** Scores straight from the Analytics Engine (formula v1.0.0). */
  scores: {
    lhs: number | null;
    vqs: number | null;
    acs: number | null;
    hypeGap: number | null;
    mqs: number | null;
    dc: number | null;
    formulaVersion: string;
    calculatedAt: string;
  };
  survival: {
    status: string;
    statusReason: string | null;
    cohortKind: string;
    ageDays: number | null;
    ageBucket: string;
    bucketSurvivalRate: number | null;
    dexSurvivalRate: number | null;
    medianReserveUsdBucket: number | null;
  };
  snapshotsTotal: number;
  observationStartedAt: string | null;
  dataKind: "live" | "mock";
}

/** A number an agent claims, bound to one evidence fact. */
export interface NumericClaim {
  label: string;
  value: number;
  evidenceId: string;
}

/** A score an agent restates — the validator checks it against the engine. */
export interface ScoreClaim {
  score: "LHS" | "VQS" | "ACS" | "Hype Gap" | "MQS" | "DC";
  value: number;
}

export interface ResearchFinding {
  id: string;
  agent: AgentName;
  title: string;
  summary: string;
  severity: FindingSeverity;
  evidenceRefs: string[];
  numericClaims: NumericClaim[];
  scoreClaims: ScoreClaim[];
  /** Observation period the claim covers, e.g. "24h" or an ISO window. */
  period: string;
  /** Source endpoint(s) the claim rests on. */
  source: string;
}

export interface ValidationViolation {
  findingId: string | null;
  rule: string;
  reason: string;
}

export interface ValidationResult {
  passed: boolean;
  checkedAt: string;
  violations: ValidationViolation[];
}

export type ReportStatus = "draft" | "approved" | "published";

export interface ShareCard {
  headline: string;
  body: string;
  hashtags: string[];
}

/** The canonical content that gets hashed for Proof of Research. */
export interface ReportContent {
  id: string;
  poolAddress: string;
  poolName: string;
  createdAt: string;
  focus: string;
  findings: ResearchFinding[];
  memoMarkdown: string;
  memoMode: "template" | "llm";
  validationPassed: boolean;
  formulaVersion: string;
}

export interface ResearchReport extends ReportContent {
  status: ReportStatus;
  updatedAt: string;
  publishedAt: string | null;
  validation: ValidationResult;
  llm: { mode: "llm" | "unavailable"; model: string | null; reason: string | null } | null;
  shareCard: ShareCard | null;
  proof: {
    signature: string;
    slot: number | null;
    verifiedAt: string;
    explorerUrl: string;
    memoHash: string;
  } | null;
}

/** What the list endpoint returns (no memo body). */
export interface ReportSummary {
  id: string;
  poolAddress: string;
  poolName: string;
  focus: string;
  status: ReportStatus;
  createdAt: string;
  publishedAt: string | null;
  findingsTotal: number;
  validationPassed: boolean;
  memoMode: "template" | "llm";
  proofSignature: string | null;
}

export function toSummary(report: ResearchReport): ReportSummary {
  return {
    id: report.id,
    poolAddress: report.poolAddress,
    poolName: report.poolName,
    focus: report.focus,
    status: report.status,
    createdAt: report.createdAt,
    publishedAt: report.publishedAt,
    findingsTotal: report.findings.length,
    validationPassed: report.validation.passed,
    memoMode: report.memoMode,
    proofSignature: report.proof?.signature ?? null,
  };
}
