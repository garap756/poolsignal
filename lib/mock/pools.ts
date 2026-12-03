// Mock pools — CLEARLY LABELED. Used only when the CoinGecko API is
// unreachable or rate-limited (HTTP 429), so pages and API routes still
// render. Every mock record carries source: "mock" and is shown in the UI
// with a "MOCK DATA" badge. Never present mock numbers as live market data.

import type { NormalizedPool } from "../coingecko/adapter";

export const MOCK_SOURCE = "mock";

const now = new Date().toISOString();

export const MOCK_POOLS: NormalizedPool[] = [
  {
    address: "MOCK1111111111111111111111111111111111111111",
    name: "MOCKA / SOL",
    dexId: "raydium",
    baseTokenId: "mocka",
    quoteTokenId: "solana",
    poolCreatedAt: "2026-12-02T10:00:00.000Z",
    priceUsd: 0.0042,
    fdvUsd: 420_000,
    marketCapUsd: 420_000,
    reserveUsd: 84_000,
    volume24hUsd: 126_000,
    priceChange24hPct: 212.5,
    priceChange1hPct: 18.2,
    txns24hBuys: 1840,
    txns24hSells: 1210,
    source: MOCK_SOURCE,
    fetchedAt: now,
  },
  {
    address: "MOCK2222222222222222222222222222222222222222",
    name: "MOCKB / SOL",
    dexId: "orca",
    baseTokenId: "mockb",
    quoteTokenId: "solana",
    poolCreatedAt: "2026-11-28T08:30:00.000Z",
    priceUsd: 0.87,
    fdvUsd: 8_700_000,
    marketCapUsd: 8_700_000,
    reserveUsd: 640_000,
    volume24hUsd: 96_000,
    priceChange24hPct: 4.1,
    priceChange1hPct: 0.3,
    txns24hBuys: 320,
    txns24hSells: 290,
    source: MOCK_SOURCE,
    fetchedAt: now,
  },
  {
    address: "MOCK3333333333333333333333333333333333333333",
    name: "MOCKC / SOL",
    dexId: "raydium",
    baseTokenId: "mockc",
    quoteTokenId: "solana",
    poolCreatedAt: "2026-12-03T02:00:00.000Z",
    priceUsd: 0.000013,
    fdvUsd: 13_000,
    marketCapUsd: 13_000,
    reserveUsd: 1_900,
    volume24hUsd: 48_000,
    priceChange24hPct: 940.0,
    priceChange1hPct: 210.0,
    txns24hBuys: 2400,
    txns24hSells: 2600,
    source: MOCK_SOURCE,
    fetchedAt: now,
  },
];

/** Mock hourly volumes (24 points) per mock pool, for ACS. */
export const MOCK_HOURLY_VOLUMES: Record<string, number[]> = {
  "MOCK1111111111111111111111111111111111111111": [
    4200, 5100, 4800, 6200, 5900, 7100, 6600, 5800, 4900, 5300, 6100, 5400,
    4700, 6900, 7200, 5800, 5100, 4600, 6300, 5700, 5200, 6800, 6100, 5500,
  ],
  "MOCK2222222222222222222222222222222222222222": [
    4000, 4100, 3900, 4050, 3980, 4020, 3990, 4080, 3950, 4010, 4030, 3970,
    4000, 4040, 3960, 4020, 3990, 4010, 3980, 4050, 4000, 4030, 3970, 4010,
  ],
  "MOCK3333333333333333333333333333333333333333": [
    50, 60, 40, 55, 200, 180, 90, 70, 12000, 15000, 300, 250,
    80, 60, 45, 70, 9000, 11000, 400, 300, 90, 75, 65, 55,
  ],
};
