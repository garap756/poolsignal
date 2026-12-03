import { timingSafeEqual } from "node:crypto";

/**
 * Snapshot jobs are open only in local development when no shared secret
 * is configured. Production always fails closed. Secrets are accepted
 * through a header only so they are not copied into URLs and access logs.
 */
export function isJobRequestAuthorized(
  headers: Pick<Headers, "get">,
  secret: string | undefined,
  nodeEnv: string | undefined,
): boolean {
  if (!secret) return nodeEnv !== "production";
  const supplied = headers.get("x-job-secret");
  if (!supplied) return false;

  const expectedBytes = Buffer.from(secret, "utf8");
  const suppliedBytes = Buffer.from(supplied, "utf8");
  if (expectedBytes.length !== suppliedBytes.length) return false;
  return timingSafeEqual(expectedBytes, suppliedBytes);
}
