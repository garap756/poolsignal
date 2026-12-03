// PoolSignal — LLM provider adapter (Phase 3).
//
// Server-only. Calls OpenRouter with the OPENROUTER_API_KEY from the
// environment (never from the browser, never logged). Default model is a
// FREE model: nvidia/nemotron-3.5-lightning:free. Paid models are never
// selected: the model id must end in ":free" unless the operator
// explicitly overrides OPENROUTER_MODEL.
//
// NOTE: the OpenRouter key stored in Muse's Secure Vault cannot be
// exported, so the running app cannot use it directly. To enable the LLM
// path, copy a free key from https://openrouter.ai/keys into .env as
// OPENROUTER_API_KEY. Without it, the orchestrator uses the labelled
// template memo — the research still works, it just says so.

export type LlmResult =
  | { mode: "llm"; text: string; model: string }
  | { mode: "unavailable"; reason: string };

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_FREE_MODEL = "nvidia/nemotron-3.5-lightning:free";

export function llmConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

export function llmModel(): string {
  return process.env.OPENROUTER_MODEL ?? DEFAULT_FREE_MODEL;
}

const SYSTEM_PROMPT =
  "You are a research-drafting assistant for PoolSignal, a Solana market-intelligence tool. " +
  "You will be given a set of already-validated findings with exact numbers. " +
  "Write ONE short paragraph (2-4 sentences) that restates those findings in plain language. " +
  "Rules: use ONLY the numbers given — never invent, round beyond what is shown, or add new figures; " +
  "never claim a token is safe, audited, manipulated, or a scam; never predict a price; " +
  "never state anything as a certainty beyond what the findings say. " +
  "If a finding is missing data, say the data is insufficient.";

/**
 * Ask the LLM to draft one narrative paragraph from validated findings.
 * The result is ALWAYS re-validated against the evidence store before
 * use; a failed validation discards the LLM text entirely.
 */
export async function draftNarrativeWithLlm(
  findingsText: string,
): Promise<LlmResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return { mode: "unavailable", reason: "no OPENROUTER_API_KEY in env" };
  }
  const model = llmModel();
  if (!model.endsWith(":free")) {
    return {
      mode: "unavailable",
      reason: `refusing non-free model "${model}" — only :free models are allowed`,
    };
  }
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
        "X-Title": "PoolSignal",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: findingsText },
        ],
        max_tokens: 1500,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      return { mode: "unavailable", reason: `OpenRouter HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) {
      return { mode: "unavailable", reason: "OpenRouter returned empty content" };
    }
    return { mode: "llm", text, model };
  } catch (err) {
    return {
      mode: "unavailable",
      reason: err instanceof Error ? err.message : "LLM request failed",
    };
  }
}
