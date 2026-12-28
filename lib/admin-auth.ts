import { createHash, timingSafeEqual } from "node:crypto";
import { PublicError } from "./errors";

export const ADMIN_COOKIE = "hv_admin";

/**
 * read:   view and export donation records
 * resend: email a donor their stored payment instructions again
 * write:  change donation records
 */
export type StaffAction = "read" | "resend" | "write";

const TOKEN_NAMES: Record<StaffAction, string[]> = {
  read: ["RECONCILE_TOKEN", "AUDIT_TOKEN"],
  resend: ["RECONCILE_TOKEN", "AUDITOR_TOKEN"],
  write: ["RECONCILE_TOKEN"],
};

export function secretsMatch(given: string, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return Boolean(given && expected) && timingSafeEqual(digest(given), digest(expected));
}

/** An unset token never grants access. */
export function tokenAllows(token: string, action: StaffAction) {
  return TOKEN_NAMES[action].some((name) => secretsMatch(token, (process.env[name] || "").trim()));
}

function cookieValue(req: Request, name: string) {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(value.join("="));
    } catch {
      return "";
    }
  }
  return "";
}

export function assertStaff(req: Request, action: StaffAction) {
  const token =
    req.headers.get("x-admin-token") ||
    (req.headers.get("authorization") || "").replace(/^Bearer /, "") ||
    cookieValue(req, ADMIN_COOKIE);
  if (!tokenAllows(token.trim(), action)) {
    throw new PublicError(401, "unauthorized", "Staff access is required.");
  }
}
