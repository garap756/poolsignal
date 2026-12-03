// Proof of Research lab (client component, devnet only).
// Flow: pick a published report → connect wallet → prepare shows the
// exact memo payload + hash BEFORE signing → sign & send with the wallet
// → verify against devnet RPC → explorer link. The wallet never signs
// anything the user has not seen.

"use client";

import { useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { Transaction } from "@solana/web3.js";
import type { ReportSummary } from "@/lib/research/types";

interface PreparedProof {
  reportId: string;
  reportHash: string;
  memoPayloadJson: string;
  transactionBase64: string;
  network: string;
}

interface Verification {
  verified: boolean;
  signature: string;
  slot: number | null;
  confirmationStatus: string | null;
  memoHash: string | null;
  hashMatches: boolean;
  protocolMatches: boolean;
  explorerUrl: string;
  reason: string | null;
}

export default function ProofLab({ reports }: { reports: ReportSummary[] }) {
  const { connection } = useConnection();
  const { publicKey, signTransaction, connected } = useWallet();
  const [reportId, setReportId] = useState(reports[0]?.id ?? "");
  const [prepared, setPrepared] = useState<PreparedProof | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = reports.find((r) => r.id === reportId);

  async function postJson(path: string, body: unknown) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      success: boolean;
      data: unknown;
      error: { message: string } | null;
    };
    if (!res.ok || !json.success) {
      throw new Error(json.error?.message ?? `Request failed (${res.status}).`);
    }
    return json.data;
  }

  async function handlePrepare() {
    if (!publicKey) return;
    setBusy("prepare");
    setError(null);
    setPrepared(null);
    setSignature(null);
    setVerification(null);
    try {
      const data = (await postJson("/api/v1/proofs/prepare", {
        reportId,
        feePayer: publicKey.toBase58(),
      })) as PreparedProof;
      setPrepared(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prepare failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSignSend() {
    if (!prepared || !signTransaction || !publicKey) return;
    setBusy("sign");
    setError(null);
    try {
      const tx = Transaction.from(Buffer.from(prepared.transactionBase64, "base64"));
      const signed = await signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
      });
      await connection.confirmTransaction(sig, "confirmed");
      setSignature(sig);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Signing/sending failed: ${err.message}`
          : "Signing/sending failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleVerify() {
    if (!signature) return;
    setBusy("verify");
    setError(null);
    try {
      const data = (await postJson("/api/v1/proofs/verify", {
        reportId,
        signature,
      })) as Verification;
      setVerification(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded border border-white/10 bg-surface p-4">
        <h2 className="mb-1 font-semibold">1. Connect a wallet (Solana devnet)</h2>
        <p className="mb-3 text-sm text-muted">
          Devnet only. The wallet only signs the Memo transaction shown in step 3 — never a
          seed phrase, never a private key, never a mainnet transaction.
        </p>
        <WalletMultiButton />
        {connected && publicKey && (
          <p className="mt-2 font-mono text-xs text-muted">
            Connected: {publicKey.toBase58()}
          </p>
        )}
      </section>

      <section className="rounded border border-white/10 bg-surface p-4">
        <h2 className="mb-1 font-semibold">2. Pick a published report</h2>
        {reports.length === 0 ? (
          <p className="text-sm text-muted">
            No published reports yet. Generate a report in the AI Research Lab, approve it,
            publish it, then come back here to anchor it on devnet.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={reportId}
              onChange={(e) => {
                setReportId(e.target.value);
                setPrepared(null);
                setSignature(null);
                setVerification(null);
              }}
              className="rounded border border-white/15 bg-bg px-3 py-2 text-sm"
            >
              {reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.poolName} — {r.id.slice(0, 8)}… ({r.status})
                </option>
              ))}
            </select>
            <button
              onClick={handlePrepare}
              disabled={!connected || busy !== null}
              className="rounded bg-primary px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
            >
              {busy === "prepare" ? "Preparing…" : "Prepare proof"}
            </button>
          </div>
        )}
        {selected && (
          <p className="mt-2 text-xs text-muted">
            {selected.poolName} · {selected.poolAddress} · {selected.findingsTotal} findings ·
            validation {selected.validationPassed ? "passed" : "FAILED"} · memo: {selected.memoMode}
          </p>
        )}
      </section>

      {prepared && (
        <section className="rounded border border-white/10 bg-surface p-4">
          <h2 className="mb-1 font-semibold">3. Review the memo BEFORE signing</h2>
          <p className="mb-2 text-sm text-muted">
            This exact JSON will be written on-chain. It contains only identifiers and the
            report hash — no report body, no email, no keys.
          </p>
          <pre className="overflow-x-auto rounded bg-bg p-3 font-mono text-xs">
            {prepared.memoPayloadJson}
          </pre>
          <p className="mt-2 font-mono text-xs text-muted">
            SHA-256: {prepared.reportHash}
            <br />
            Network: {prepared.network} (devnet)
          </p>
          <button
            onClick={handleSignSend}
            disabled={busy !== null}
            className="mt-3 rounded bg-positive px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
          >
            {busy === "sign" ? "Waiting for wallet…" : "Sign & send Memo transaction"}
          </button>
        </section>
      )}

      {signature && (
        <section className="rounded border border-white/10 bg-surface p-4">
          <h2 className="mb-1 font-semibold">4. Verify on-chain</h2>
          <p className="font-mono text-xs break-all text-muted">{signature}</p>
          <a
            className="mt-1 block text-sm text-primary hover:underline"
            href={`https://explorer.solana.com/tx/${signature}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
          >
            Open in Solana Explorer (devnet)
          </a>
          <button
            onClick={handleVerify}
            disabled={busy !== null}
            className="mt-3 rounded bg-primary px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40"
          >
            {busy === "verify" ? "Verifying…" : "Verify against devnet RPC"}
          </button>
        </section>
      )}

      {verification && (
        <section
          className={`rounded border p-4 ${
            verification.verified ? "border-positive/40 bg-positive/10" : "border-risk/40 bg-risk/10"
          }`}
        >
          <h2 className="font-semibold">
            {verification.verified ? "Verified on devnet" : "Verification failed"}
          </h2>
          <ul className="mt-2 space-y-1 font-mono text-xs">
            <li>hash matches report: {String(verification.hashMatches)}</li>
            <li>protocol matches PoolSignal v1: {String(verification.protocolMatches)}</li>
            <li>confirmation: {verification.confirmationStatus ?? "—"}</li>
            <li>slot: {verification.slot ?? "—"}</li>
            <li>memo hash: {verification.memoHash ?? "—"}</li>
          </ul>
          {verification.reason && (
            <p className="mt-2 text-sm text-risk">{verification.reason}</p>
          )}
        </section>
      )}

      {error && (
        <p className="rounded border border-risk/40 bg-risk/10 p-3 text-sm text-risk">{error}</p>
      )}
    </div>
  );
}
