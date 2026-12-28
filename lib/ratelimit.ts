import { PublicError } from "./errors";

// Counters live in memory, so each server instance keeps its own. Treat this as a
// first line of defence and add a hosting firewall rule for a site-wide limit.

type Hit = { count: number; resetAt: number };
const hits = new Map<string, Hit>();
const MAX_KEYS = 10_000;

export const LIMITS = {
  // Mobile networks put many donors behind one address, so the per-address limit is generous.
  donation: { max: 20, windowMs: 60_000 },
  recipient: { max: 5, windowMs: 60 * 60_000 },
  document: { max: 30, windowMs: 60_000 },
  signIn: { max: 10, windowMs: 10 * 60_000 },
} as const;

export function clientIp(req: Request) {
  return (
    req.headers.get("x-real-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0] ||
    "unknown"
  ).trim();
}

export function enforceLimit(name: keyof typeof LIMITS, key: string) {
  const now = Date.now();
  const id = `${name}:${key}`;
  const { max, windowMs } = LIMITS[name];

  let hit = hits.get(id);
  if (!hit || hit.resetAt <= now) {
    if (hits.size >= MAX_KEYS) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      if (hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value!);
    }
    hit = { count: 0, resetAt: now + windowMs };
    hits.set(id, hit);
  }
  if (hit.count >= max) {
    throw new PublicError(429, "too_many_requests", "Too many requests. Please wait and try again.");
  }
  hit.count++;
}

export const resetLimits = () => hits.clear();
