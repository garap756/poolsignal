// PoolSignal — devnet Proof of Research smoke test (Phase 3).
//
// End-to-end without any user wallet: generate an EPHEMERAL devnet
// keypair (in memory only, never written to disk), airdrop 1 SOL from
// the devnet faucet, send a Memo transaction anchoring a dummy report
// hash, then verify it via devnet RPC — the same code path the API
// routes use. Prints the signature (public devnet data) and the
// verification result. Run: npx tsx scripts/proof-smoke-devnet.ts
// Requires network access to api.devnet.solana.com.

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
} from "@solana/web3.js";
import { buildMemoPayload, hashReport } from "../lib/proof/canonical";
import { MEMO_PROGRAM_ID, verifyProofTx } from "../lib/proof/solana";
import type { ReportContent } from "../lib/research/types";

async function main(): Promise<void> {
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");

  // Ephemeral test identity — devnet only, in memory, never persisted.
  // If SMOKE_KEYPAIR_PATH is set (funded devnet test keypair, e.g. after
  // the RPC faucet 410s), use it and skip the airdrop when funded.
  const fs = await import("node:fs");
  const fundedPath = process.env.SMOKE_KEYPAIR_PATH;
  let keypair: Keypair;
  if (fundedPath && fs.existsSync(fundedPath)) {
    const secret = JSON.parse(fs.readFileSync(fundedPath, "utf8")) as number[];
    keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
    console.log(`Funded devnet keypair: ${keypair.publicKey.toBase58()}`);
  } else {
    keypair = Keypair.generate();
    console.log(`Ephemeral devnet keypair: ${keypair.publicKey.toBase58()}`);
  }
  const balance = await connection.getBalance(keypair.publicKey, "confirmed");
  if (balance < 100_000) {
    const airdropSig = await connection.requestAirdrop(keypair.publicKey, LAMPORTS_PER_SOL);
    await connection.confirmTransaction(airdropSig, "confirmed");
    console.log(`Airdrop confirmed: ${airdropSig.slice(0, 16)}…`);
  } else {
    console.log(`Skipping airdrop, balance ${(balance / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
  }

  const dummyReport: ReportContent = {
    id: "00000000-0000-4000-8000-000000000001",
    poolAddress: "279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY",
    poolName: "goob / SOL",
    createdAt: new Date().toISOString(),
    focus: "overview",
    findings: [],
    memoMarkdown: "# Smoke test memo",
    memoMode: "template",
    validationPassed: true,
    formulaVersion: "1.0.0",
  };
  const reportHash = hashReport(dummyReport);
  const memoPayload = buildMemoPayload(dummyReport.id, reportHash);
  const memoJson = JSON.stringify(memoPayload);

  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: keypair.publicKey,
    blockhash,
    lastValidBlockHeight,
  }).add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(memoJson, "utf8"),
    }),
  );
  // Send + confirm over plain HTTP polling (no websocket: ws is broken in
  // this sandbox and sendAndConfirmTransaction would report expiry even
  // when the tx lands).
  tx.sign(keypair);
  const rawTx = tx.serialize();
  const signature = await connection.sendRawTransaction(rawTx, {
    skipPreflight: false,
  });
  console.log(`Memo tx sent: ${signature}`);
  console.log(`Explorer: https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  const deadline = Date.now() + 60_000;
  let confirmationStatus: string | null = null;
  while (Date.now() < deadline) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const st = value[0];
    if (st?.err) throw new Error(`Tx failed on-chain: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
      confirmationStatus = st.confirmationStatus;
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!confirmationStatus) {
    throw new Error("Smoke test FAILED: tx not confirmed within 60s (check explorer).");
  }
  console.log(`Confirmed: ${confirmationStatus}`);

  const verification = await verifyProofTx(dummyReport, signature);
  console.log(
    `Verification: verified=${verification.verified} hashMatches=${verification.hashMatches} ` +
      `protocolMatches=${verification.protocolMatches} status=${verification.confirmationStatus} ` +
      `slot=${verification.slot} reason=${verification.reason ?? "none"}`,
  );
  if (!verification.verified) {
    throw new Error(`Smoke test FAILED: ${verification.reason ?? "not verified"}`);
  }
  // Sanity: a wrong hash must NOT verify.
  const wrong = await verifyProofTx(
    { ...dummyReport, memoMarkdown: "# Smoke test memo (tampered)" },
    signature,
  );
  console.log(`Tampered-report check: verified=${wrong.verified} (expected false)`);
  if (wrong.verified) {
    throw new Error("Smoke test FAILED: tampered report verified as true.");
  }
  console.log("SMOKE PASS: memo anchored + verified on devnet; tampered report rejected.");
  void PublicKey;
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err instanceof Error ? err.message : err}`);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
});
