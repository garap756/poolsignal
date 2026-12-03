import { afterEach, describe, expect, it } from "vitest";
import { getPgPool } from "../client";

const globalForPool = globalThis as typeof globalThis & {
  __poolSignalPgPool?: { end: () => Promise<void> };
};

// Dummy URLs: creating a Pool does not open a connection until first use,
// so no network traffic happens in this test.
const POOLED = "postgres://user:pass@pooled-host:5432/db";
const UNPOOLED = "postgres://user:pass@direct-host:5432/db";

function connectionStringOf(
  pool: ReturnType<typeof getPgPool>,
): string | undefined {
  return (
    pool as unknown as { options?: { connectionString?: string } }
  ).options?.connectionString;
}

async function resetPool(): Promise<void> {
  const pool = globalForPool.__poolSignalPgPool;
  if (pool) {
    delete globalForPool.__poolSignalPgPool;
    await pool.end();
  }
}

afterEach(async () => {
  await resetPool();
  delete process.env.DATABASE_URL;
  delete process.env.DATABASE_URL_UNPOOLED;
});

describe("getPgPool connection selection", () => {
  it("prefers DATABASE_URL_UNPOOLED when both are set", () => {
    process.env.DATABASE_URL = POOLED;
    process.env.DATABASE_URL_UNPOOLED = UNPOOLED;
    expect(connectionStringOf(getPgPool())).toBe(UNPOOLED);
  });

  it("falls back to DATABASE_URL when no unpooled URL exists", () => {
    process.env.DATABASE_URL = POOLED;
    expect(connectionStringOf(getPgPool())).toBe(POOLED);
  });

  it("returns null when neither URL is set", () => {
    expect(getPgPool()).toBeNull();
  });
});
