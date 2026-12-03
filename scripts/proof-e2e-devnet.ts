// PoolSignal — full research → publish → devnet proof chain (2.0 P0).
//
// Drives the real API routes against a running dev server (default
// http://localhost:3100): generate a research report, approve + publish it,
// prepare a Proof of Research memo transaction, sign + send it with a
// funded devnet keypair, then verify it through the API. Also checks the
// new 2.0 gates: prepare must refuse an unpublished/unknown report.
//
// Usage:
//   npm run dev (in another terminal; or next start)
//   SMOKE_KEYPAIR_PATH=~/.devnet-test-keypair.json npx tsx scripts/proof-e2e-devnet.ts
//   POOLSIGNAL_BASE_URL=http://localhost:3100 npx tsx scripts/proof-e2e-devnet.ts
// Env: POOLSIGNAL_BASE_URL (default http://localhost:3100),
// SMOKE_KEYPAIR_PATH (required — funded devnet keypair, never committed).
// Exits 0 on PASS, 1 on any failure. Devnet only; spends ~0.000005 SOL.

import { readFileSync } from "node:fs";
import {
  Connection,
  Keypair,
  Transaction,
  clusterApiUrl,
} from "@solana/web3.js";

const BASE = process.env.POOLSIGNAL_BASE_URL ?? "http://localhost:3100";
const POOL_ADDRESS = "279Qop1d1xunRcH9tDgN211fBrDNWkwbMkmRiqew8YBY"; // goob / SOL

interface ApiResponse {
  success?: boolean;
  data?: {
    id?: string;
    report?: { id?: string; status?: string };
    status?: string;
    unsignedTx?: string;
    transaction?: string;
    transactionBase64?: string;
    reportHash?: string;
    hash?: string;
    verified?: boolean;
    confirmationStatus?: string;
  };
  error?: unknown;
}

async function post(
  path: string,
  body: unknown,
): Promise<{ http: number; json: ApiResponse | null }> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as ApiResponse | null;
  return { http: res.status, json };
}

function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function reqString(value: unknown, message: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(message);
  return value;
}

async function main(): Promise<void> {
  const keypairPath = process.env.SMOKE_KEYPAIR_PATH;
  if (!keypairPath) throw new Error("SMOKE_KEYPAIR_PATH is required.");
  const secret = JSON.parse(readFileSync(keypairPath, "utf8")) as number[];
  const keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
  const feePayer = keypair.publicKey.toBase58();
  console.log(`Fee payer: ${feePayer} (devnet only)`);

  // 1. Gate check: prepare must refuse an unknown report.
  const badPrepare = await post("/api/v1/proofs/prepare", {
    reportId: "00000000-0000-4000-8000-000000000099",
    feePayer,
  });
  console.log(`Gate (unknown report prepare): HTTP ${badPrepare.http}`);
  must(badPrepare.http === 404, `expected 404 for unknown report, got ${badPrepare.http}`);

  // 2. Generate a research report.
  const gen = await post("/api/v1/research/generate", { address: POOL_ADDRESS });
  console.log(`Generate: HTTP ${gen.http}`);
  must((gen.http === 200 || gen.http === 201) && gen.json?.success, `generate failed: ${JSON.stringify(gen.json)?.slice(0, 300)}`);
  const reportId = reqString(
    gen.json.data?.report?.id ?? gen.json.data?.id,
    "generate returned no report id",
  );
  console.log(`Report: ${reportId} (status ${gen.json.data?.report?.status ?? gen.json.data?.status})`);

  // 3. Approve + publish.
  const approve = await post(`/api/v1/reports/${reportId}/approve`, {});
  console.log(`Approve: HTTP ${approve.http}`);
  must(approve.http === 200 && approve.json?.success, `approve failed: ${JSON.stringify(approve.json)?.slice(0, 300)}`);
  const publish = await post(`/api/v1/reports/${reportId}/publish`, {});
  console.log(`Publish: HTTP ${publish.http}`);
  must(publish.http === 200 && publish.json?.success, `publish failed: ${JSON.stringify(publish.json)?.slice(0, 300)}`);

  // 4. Prepare the memo transaction.
  const prepare = await post("/api/v1/proofs/prepare", { reportId, feePayer });
  console.log(`Prepare: HTTP ${prepare.http}`);
  must(prepare.http === 200 && prepare.json?.success, `prepare failed: ${JSON.stringify(prepare.json)?.slice(0, 300)}`);
  const unsignedTx = reqString(
    prepare.json.data?.transactionBase64 ??
      prepare.json.data?.unsignedTx ??
      prepare.json.data?.transaction,
    "prepare returned no unsigned tx",
  );
  console.log(`Memo hash: ${prepare.json.data?.reportHash ?? prepare.json.data?.hash ?? "n/a"}`);

  // 5. Sign + send on devnet, wait for finalization.
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  const tx = Transaction.from(Buffer.from(unsignedTx, "base64"));
  tx.sign(keypair);
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  console.log(`Memo tx sent: ${signature}`);
  console.log(`Explorer: https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  const deadline = Date.now() + 90_000;
  let finalized = false;
  while (Date.now() < deadline) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const st = value[0];
    if (st?.err) throw new Error(`Tx failed on-chain: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "finalized") {
      finalized = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  must(finalized, "tx not finalized within 90s");
  console.log("Confirmed: finalized");

  // 6. Verify through the API (must check published state + finality).
  const verify = await post("/api/v1/proofs/verify", { reportId, signature });
  console.log(`Verify: HTTP ${verify.http} -> ${JSON.stringify(verify.json?.data)?.slice(0, 300)}`);
  must(verify.http === 200 && verify.json?.success, `verify request failed: ${JSON.stringify(verify.json)?.slice(0, 300)}`);
  const v = verify.json.data;
  must(v?.verified === true, `verify returned verified=false: ${JSON.stringify(v)?.slice(0, 300)}`);
  must(v?.confirmationStatus === "finalized", `expected finalized, got ${v?.confirmationStatus}`);

  console.log("E2E PASS: research -> publish -> memo tx finalized -> API verify true.");
}

main().catch((err) => {
  console.error(`E2E FAIL: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
