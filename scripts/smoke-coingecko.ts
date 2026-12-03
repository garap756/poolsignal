// PoolSignal smoke test — CoinGecko public API.
// Usage: npm run smoke:coingecko
// Calls each adapter endpoint once and reports per-endpoint status.
// A 429 is reported, not fatal: the app falls back to labelled mock data.
// Exit code 0 when at least one live endpoint succeeds; exit 1 when none do.
// Loads .env (server-side only; values are never printed).

import { readFileSync } from "node:fs";
import path from "node:path";

for (const line of readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
}

import {
  getCoinGeckoConfig,
  getFilteredPools,
  getNewPools,
  getPool,
  getPoolOHLCV,
  getTokenPrice,
  getTrendingPools,
} from "../lib/coingecko/adapter";

interface CheckResult {
  name: string;
  endpoint: string;
  ok: boolean;
  status: number | string;
  detail: string;
}

const results: CheckResult[] = [];

async function check<T>(
  name: string,
  endpoint: string,
  fn: () => Promise<{ data: T; status: number }>,
  describe: (data: T) => string,
): Promise<void> {
  try {
    const res = await fn();
    results.push({ name, endpoint, ok: true, status: res.status, detail: describe(res.data) });
  } catch (err) {
    const status =
      err && typeof err === "object" && "status" in err
        ? (err as { status: number }).status
        : "error";
    const note =
      status === 429
        ? "RATE LIMITED — public plan quota hit; app falls back to labelled mock data"
        : status === 401 || status === 403
          ? "NOT AVAILABLE on public plan (needs Analyst key — claim by 12 Dec 23:59 UTC)"
          : err instanceof Error
            ? err.message
            : "unknown error";
    results.push({ name, endpoint, ok: false, status, detail: note });
  }
}

async function main(): Promise<void> {
  const config = getCoinGeckoConfig();
  console.log("PoolSignal — CoinGecko smoke test");
  console.log(`Base URL: ${config.baseUrl}`);
  console.log(`Plan: ${config.plan} (API key configured: ${config.hasApiKey ? "yes" : "no"})`);
  console.log(`Time: ${new Date().toISOString()}\n`);

  await check("new_pools", "/onchain/networks/solana/new_pools", () => getNewPools(1), (d) => {
    const list = d as { data: unknown[] };
    return `${list.data.length} pools returned`;
  });

  await check("trending_pools", "/onchain/networks/solana/trending_pools", () => getTrendingPools(), (d) => {
    const list = d as { data: unknown[] };
    return `${list.data.length} pools returned`;
  });

  // Use the first new pool for the detail + OHLCV checks, and its base
  // token mint for the token_price check, when available.
  let firstAddress: string | null = null;
  let firstTokenId: string | null = null;
  try {
    const fresh = await getNewPools(1);
    const first = fresh.data.data[0];
    firstAddress = first?.attributes?.address ?? null;
    firstTokenId = first?.relationships?.base_token?.data?.id ?? null;
  } catch {
    firstAddress = null;
    firstTokenId = null;
  }

  if (firstAddress) {
    const addr = firstAddress;
    await check("pool_detail", `/onchain/networks/solana/pools/${addr}`, () => getPool(addr), (d) => {
      const pool = d as { data: { attributes: { name: string } } };
      return `name=${pool.data.attributes.name}`;
    });
    await check(
      "pool_ohlcv",
      `/onchain/networks/solana/pools/${addr}/ohlcv/hour`,
      () => getPoolOHLCV(addr, "hour", 1, 24),
      (d) => {
        const rows = (d as { data: { attributes: { ohlcv_list: unknown[] } } }).data.attributes.ohlcv_list;
        return `${rows.length} hourly candles`;
      },
    );
    await check(
      "token_price",
      `/onchain/simple/networks/solana/token_price/${firstTokenId ?? firstAddress}`,
      () => getTokenPrice((firstTokenId ?? firstAddress) as string),
      (d) => `usd=${(d as { usd: number | null }).usd ?? "null"}`,
    );
  } else {
    results.push({
      name: "pool_detail",
      endpoint: "/onchain/networks/solana/pools/{address}",
      ok: false,
      status: "skipped",
      detail: "skipped — no pool address from new_pools",
    });
    results.push({
      name: "pool_ohlcv",
      endpoint: "/onchain/networks/solana/pools/{address}/ohlcv/hour",
      ok: false,
      status: "skipped",
      detail: "skipped — no pool address from new_pools",
    });
    results.push({
      name: "token_price",
      endpoint: "/onchain/simple/networks/solana/token_price/{address}",
      ok: false,
      status: "skipped",
      detail: "skipped — no pool address from new_pools",
    });
  }

  await check(
    "megafilter",
    "GET /onchain/pools/megafilter?page=1&networks=solana",
    () => getFilteredPools({ page: 1 }),
    (d) => `${(d as { data: unknown[] }).data.length} pools returned`,
  );

  console.log("Results:");
  for (const r of results) {
    console.log(`  [${r.ok ? "OK  " : "FAIL"}] ${r.name} (${r.endpoint}) — HTTP ${r.status} — ${r.detail}`);
  }
  const okCount = results.filter((r) => r.ok).length;
  console.log(`\n${okCount}/${results.length} endpoints live.`);
  if (okCount === 0) {
    console.log("No live endpoint responded — the app will serve labelled mock data.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Smoke test crashed:", err);
  process.exit(1);
});
