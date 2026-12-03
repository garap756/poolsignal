import { describe, expect, it } from "vitest";
import {
  COLLECTOR_STALE_AFTER_MS,
  deriveCollectorStatus,
} from "../pipeline-status";

const NOW = Date.parse("2026-12-03T16:00:00.000Z");

function at(msBefore: number): string {
  return new Date(NOW - msBefore).toISOString();
}

describe("deriveCollectorStatus", () => {
  it("never ran -> not_started", () => {
    expect(
      deriveCollectorStatus({ lastRunAt: null, lastRunOk: false }, NOW),
    ).toEqual({ status: "not_started", lastRunAgeSeconds: null });
  });

  it("last run failed -> last_run_failed regardless of age", () => {
    expect(
      deriveCollectorStatus({ lastRunAt: at(60_000), lastRunOk: false }, NOW),
    ).toEqual({ status: "last_run_failed", lastRunAgeSeconds: 60 });
  });

  it("successful run 10 minutes ago -> recent_success", () => {
    expect(
      deriveCollectorStatus({ lastRunAt: at(10 * 60_000), lastRunOk: true }, NOW),
    ).toEqual({ status: "recent_success", lastRunAgeSeconds: 600 });
  });

  it("successful run exactly at the stale boundary -> recent_success (strict >)", () => {
    expect(
      deriveCollectorStatus(
        { lastRunAt: at(COLLECTOR_STALE_AFTER_MS), lastRunOk: true },
        NOW,
      ),
    ).toEqual({
      status: "recent_success",
      lastRunAgeSeconds: COLLECTOR_STALE_AFTER_MS / 1000,
    });
  });

  it("successful run 1s past the stale boundary -> stale", () => {
    expect(
      deriveCollectorStatus(
        { lastRunAt: at(COLLECTOR_STALE_AFTER_MS + 1000), lastRunOk: true },
        NOW,
      ),
    ).toEqual({
      status: "stale",
      lastRunAgeSeconds: COLLECTOR_STALE_AFTER_MS / 1000 + 1,
    });
  });

  it("unparseable lastRunAt -> not_started", () => {
    expect(
      deriveCollectorStatus({ lastRunAt: "not-a-date", lastRunOk: true }, NOW),
    ).toEqual({ status: "not_started", lastRunAgeSeconds: null });
  });

  it("future lastRunAt clamps age to 0", () => {
    expect(
      deriveCollectorStatus(
        { lastRunAt: new Date(NOW + 60_000).toISOString(), lastRunOk: true },
        NOW,
      ),
    ).toEqual({ status: "recent_success", lastRunAgeSeconds: 0 });
  });
});
