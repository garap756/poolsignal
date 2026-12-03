// PoolSignal — Proof of Research (/proof).
// Anchors a published report's SHA-256 hash in a Solana devnet Memo
// transaction. The memo holds identifiers + hash only; verification
// re-reads the transaction from devnet RPC and compares the hash.

import { connection } from "next/server";
import { loadReports } from "@/lib/research/store";
import { toSummary } from "@/lib/research/types";
import ProofLab from "./ProofLab";

export const instant = false; // allow blocking dynamic render (live report list)

export default async function ProofPage() {
  await connection();
  const reports = await loadReports();
  const published = reports
    .filter((r) => r.status === "published")
    .map(toSummary);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Proof of Research</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Anchor a published report on Solana devnet: its SHA-256 hash is written into a
          Memo transaction, so anyone can re-hash the report and check it matches. The
          chain stores proof of integrity — never the report itself, never a secret.
        </p>
      </div>
      <ProofLab reports={published} />
      <section className="rounded border border-white/10 bg-surface p-4 text-sm text-muted">
        <h2 className="mb-1 font-semibold text-text">How verification works</h2>
        <p>
          Prepare → the server builds an unsigned Memo transaction from the report&apos;s
          canonical hash. Sign → your wallet signs exactly the memo shown above. Verify →
          the server fetches the transaction from devnet RPC and checks it is
          confirmed/finalized, carries a PoolSignal v1 memo, and its hash equals the
          report&apos;s hash. A signature from the browser alone is never trusted.
        </p>
      </section>
    </div>
  );
}
