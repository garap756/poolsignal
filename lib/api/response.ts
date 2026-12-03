// Standard API response envelope + error mapping for all /api/v1 routes.
//   { success, data, error, meta: { provider, fetchedAt, source } }

import { NextResponse } from "next/server";
import type { CoinGeckoError } from "../coingecko/types";

export interface ApiMeta {
  provider: "coingecko";
  fetchedAt: string;
  /** Source endpoint path that produced the data, or "mock". */
  source: string;
  /** "live" when data came from CoinGecko, "mock" when it is labelled mock. */
  dataKind: "live" | "mock";
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { code: string; message: string } | null;
  meta: ApiMeta;
}

export function meta(source: string, dataKind: ApiMeta["dataKind"]): ApiMeta {
  return { provider: "coingecko", fetchedAt: new Date().toISOString(), source, dataKind };
}

export function ok<T>(data: T, source: string, dataKind: ApiMeta["dataKind"] = "live", status = 200) {
  const body: ApiEnvelope<T> = { success: true, data, error: null, meta: meta(source, dataKind) };
  return NextResponse.json(body, { status });
}

export function fail(
  status: number,
  code: string,
  message: string,
  source = "poolsignal",
  dataKind: ApiMeta["dataKind"] = "live",
) {
  const body: ApiEnvelope<null> = {
    success: false,
    data: null,
    error: { code, message },
    meta: meta(source, dataKind),
  };
  return NextResponse.json(body, { status });
}

/**
 * Map a thrown error to an HTTP status.
 *   400 invalid input · 404 not found · 429 CoinGecko rate limit ·
 *   502 upstream network failure · 503 upstream unavailable · 500 other.
 */
export function mapErrorToResponse(err: unknown, source = "poolsignal") {
  if (err && typeof err === "object" && "status" in err) {
    const cg = err as CoinGeckoError;
    const status = cg.status ?? 500;
    if (status === 404) return fail(404, "NOT_FOUND", "Resource not found on CoinGecko.", source);
    if (status === 429) {
      return fail(
        429,
        "RATE_LIMITED",
        "CoinGecko rate limit reached (public plan: 5-15 calls/min). Retry after a minute or set COINGECKO_API_KEY.",
        source,
      );
    }
    if (status === 401 || status === 403) {
      return fail(401, "UPSTREAM_UNAUTHORIZED", "CoinGecko rejected the request (plan or key).", source);
    }
    if (status === 502) return fail(502, "UPSTREAM_ERROR", "CoinGecko request failed (network).", source);
    if (status >= 500) return fail(503, "UPSTREAM_UNAVAILABLE", "CoinGecko is unavailable.", source);
    return fail(status, "UPSTREAM_ERROR", cg.message || "CoinGecko request failed.", source);
  }
  if (err instanceof Error && err.message.includes("not found")) {
    return fail(404, "NOT_FOUND", err.message, source);
  }
  return fail(500, "INTERNAL_ERROR", "Internal server error.", source);
}

export function isCoinGeckoRateLimit(err: unknown): boolean {
  return !!err && typeof err === "object" && "status" in err && (err as CoinGeckoError).status === 429;
}
