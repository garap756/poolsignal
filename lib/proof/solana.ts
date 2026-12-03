// PoolSignal — Solana Proof of Research (Phase 3, DEVNET ONLY).
//
// Flow: publish a report → hash its canonical content (SHA-256) → build
// a Memo transaction carrying ONLY {protocol, version, report_id,
// hash_algorithm, report_hash} → the user signs it with their own
// non-custodial wallet → verify on-chain via RPC.
//
// Verification never trusts a signature from the browser: it fetches the
// transaction from devnet RPC and checks that the transaction is
// confirmed/finalized, that the memo instruction decodes to our protocol
// identifier, and that the memo hash equals the hash of the report.
// No smart contract, no token, no mainnet — devnet only.

import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
} from "@solana/web3.js";
import type { ReportContent } from "../research/types";
import { buildMemoPayload, hashReport } from "./canonical";

if (typeof window !== "undefined") {
  throw new Error("lib/proof/solana is server-only and must never run in the browser.");
}

export const SOLANA_NETWORK = "devnet" as const;
export const DEVNET_RPC_URL = clusterApiUrl("devnet");
export const MEMO_PROGRAM_ID = new PublicKey(
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
);

export function devnetConnection(): Connection {
  return new Connection(DEVNET_RPC_URL, "confirmed");
}

export function explorerUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Minimal base58 decoder (instruction data from getTransaction). */
export function base58Decode(input: string): Uint8Array {
  const bytes: number[] = [0];
  for (const ch of input) {
    const value = BASE58_ALPHABET.indexOf(ch);
    if (value < 0) throw new Error(`Invalid base58 character: ${ch}`);
    let carry = value;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Leading "1"s are leading zero bytes.
  let leadingZeros = 0;
  for (const ch of input) {
    if (ch !== "1") break;
    leadingZeros += 1;
  }
  const out = new Uint8Array(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[out.length - 1 - i] = bytes[i];
  }
  return out;
}

export interface PreparedProof {
  reportId: string;
  reportHash: string;
  memoPayload: ReturnType<typeof buildMemoPayload>;
  memoPayloadJson: string;
  transactionBase64: string;
  blockhash: string;
  lastValidBlockHeight: number;
  network: typeof SOLANA_NETWORK;
}

/**
 * Build the unsigned Memo transaction for a report. The client (wallet)
 * signs and sends it; the server never sees a private key.
 */
export async function prepareProofTx(
  report: ReportContent,
  feePayerBase58: string,
): Promise<PreparedProof> {
  const feePayer = new PublicKey(feePayerBase58);
  const reportHash = hashReport(report);
  const memoPayload = buildMemoPayload(report.id, reportHash);
  const memoPayloadJson = JSON.stringify(memoPayload);
  const connection = devnetConnection();
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer,
    blockhash,
    lastValidBlockHeight,
  }).add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(memoPayloadJson, "utf8"),
    }),
  );
  return {
    reportId: report.id,
    reportHash,
    memoPayload,
    memoPayloadJson,
    transactionBase64: tx
      .serialize({ requireAllSignatures: false })
      .toString("base64"),
    blockhash,
    lastValidBlockHeight,
    network: SOLANA_NETWORK,
  };
}

export interface ProofVerification {
  verified: boolean;
  signature: string;
  slot: number | null;
  confirmationStatus: string | null;
  memoHash: string | null;
  memoReportId: string | null;
  hashMatches: boolean;
  protocolMatches: boolean;
  explorerUrl: string;
  reason: string | null;
}

/**
 * Verify a memo transaction against a report, using devnet RPC only.
 * Returns verified=false (with a reason) instead of throwing for every
 * expected failure mode, so the API can report it cleanly.
 */
export async function verifyProofTx(
  report: ReportContent,
  signature: string,
): Promise<ProofVerification> {
  const expectedHash = hashReport(report);
  const base: ProofVerification = {
    verified: false,
    signature,
    slot: null,
    confirmationStatus: null,
    memoHash: null,
    memoReportId: null,
    hashMatches: false,
    protocolMatches: false,
    explorerUrl: explorerUrl(signature),
    reason: null,
  };
  let tx;
  let connection: Connection;
  let confirmationStatus: string | null = null;
  try {
    connection = devnetConnection();
    const statuses = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const signatureStatus = statuses.value[0];
    if (!signatureStatus) {
      return { ...base, reason: "Transaction not found on devnet (yet)." };
    }
    confirmationStatus = signatureStatus.confirmationStatus ?? null;
    if (signatureStatus.err) {
      return {
        ...base,
        slot: signatureStatus.slot,
        confirmationStatus,
        reason: `Transaction failed on-chain: ${JSON.stringify(signatureStatus.err)}`,
      };
    }
    if (confirmationStatus !== "finalized") {
      return {
        ...base,
        slot: signatureStatus.slot,
        confirmationStatus,
        reason: "Transaction is confirmed but not finalized on devnet yet.",
      };
    }
    tx = await connection.getTransaction(signature, {
      commitment: "finalized",
      maxSupportedTransactionVersion: 0,
    });
  } catch (err) {
    return { ...base, reason: `Devnet RPC lookup failed: ${err instanceof Error ? err.message : "unknown"}` };
  }
  if (!tx) {
    return {
      ...base,
      confirmationStatus,
      reason: "Finalized transaction data is not available from devnet RPC yet.",
    };
  }
  if (tx.meta?.err) {
    return {
      ...base,
      slot: tx.slot,
      confirmationStatus,
      reason: `Transaction failed on-chain: ${JSON.stringify(tx.meta.err)}`,
    };
  }

  // Decode the memo instruction: find the instruction whose program is
  // the Memo program and parse its data as our JSON payload.
  // Preferred path: getParsedTransaction decodes spl-memo for us.
  // Fallback: raw getTransaction + an inline base58 decoder (no new dep).
  let memoJson: string | null = null;
  try {
    const parsedTx = await connection.getParsedTransaction(signature, {
      commitment: "finalized",
      maxSupportedTransactionVersion: 0,
    });
    if (parsedTx) {
      for (const ix of parsedTx.transaction.message.instructions) {
        const program = (ix as { program?: string }).program;
        const parsed = (ix as { parsed?: { info?: { memo?: string }; type?: string } }).parsed;
        if (program === "spl-memo" && parsed?.info?.memo) {
          memoJson = parsed.info.memo;
          break;
        }
      }
    }
  } catch {
    // Fall through to the raw decode below.
  }
  if (!memoJson) {
    // Raw fallback: decode the memo instruction data ourselves.
    // Legacy messages carry base58-encoded `data`; v0 messages carry
    // raw bytes in `compiledInstructions`.
    const message = tx.transaction.message;
    if ("instructions" in message) {
      for (const ix of message.instructions) {
        const programId = message.accountKeys[ix.programIdIndex].toBase58();
        if (programId !== MEMO_PROGRAM_ID.toBase58()) continue;
        memoJson = Buffer.from(base58Decode(ix.data)).toString("utf8");
        break;
      }
    } else {
      for (const ix of message.compiledInstructions) {
        const programId = message.staticAccountKeys[ix.programIdIndex].toBase58();
        if (programId !== MEMO_PROGRAM_ID.toBase58()) continue;
        memoJson = Buffer.from(ix.data).toString("utf8");
        break;
      }
    }
  }
  if (!memoJson) {
    return { ...base, slot: tx.slot, confirmationStatus, reason: "No Memo program instruction found in this transaction." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(memoJson);
  } catch {
    return { ...base, slot: tx.slot, confirmationStatus, reason: "Memo data is not valid JSON." };
  }
  const p = parsed as Record<string, unknown>;
  const protocolMatches =
    p.protocol === "PoolSignal" && p.version === 1 && p.hash_algorithm === "SHA-256";
  const memoHash = typeof p.report_hash === "string" ? p.report_hash : null;
  const memoReportId = typeof p.report_id === "string" ? p.report_id : null;
  const hashMatches = memoHash === expectedHash;
  const reportMatches = memoReportId === report.id;
  const verified = protocolMatches && hashMatches && reportMatches;
  return {
    ...base,
    verified,
    slot: tx.slot,
    confirmationStatus,
    memoHash,
    memoReportId,
    hashMatches,
    protocolMatches,
    reason: verified
      ? null
      : !protocolMatches
        ? "Memo is not a PoolSignal v1 payload."
        : !reportMatches
          ? `Memo report_id (${memoReportId}) does not match this report.`
          : "Memo hash does not match the hash of this report — the report changed after signing.",
  };
}
