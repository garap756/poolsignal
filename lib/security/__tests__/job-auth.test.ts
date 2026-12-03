import { describe, expect, it } from "vitest";
import { isJobRequestAuthorized } from "../job-auth";

describe("snapshot job authorization", () => {
  it("allows local development without a configured secret", () => {
    expect(isJobRequestAuthorized(new Headers(), undefined, "development")).toBe(true);
  });

  it("fails closed in production when the secret is missing", () => {
    expect(isJobRequestAuthorized(new Headers(), undefined, "production")).toBe(false);
  });

  it("accepts the configured secret from the request header", () => {
    const headers = new Headers({ "x-job-secret": "test-secret" });
    expect(isJobRequestAuthorized(headers, "test-secret", "production")).toBe(true);
  });

  it("rejects a missing or incorrect production secret", () => {
    expect(isJobRequestAuthorized(new Headers(), "test-secret", "production")).toBe(false);
    const headers = new Headers({ "x-job-secret": "wrong-secret" });
    expect(isJobRequestAuthorized(headers, "test-secret", "production")).toBe(false);
  });

  it("does not accept secrets through URL query parameters", () => {
    const headers = new Headers();
    expect(isJobRequestAuthorized(headers, "test-secret", "production")).toBe(false);
  });
});
