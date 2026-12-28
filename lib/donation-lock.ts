import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { PublicError, logEvent, storageUnavailable } from "./errors";
import { UnsettledWriteError, wpFetch } from "./wp-intents";

// Server instances share nothing except WordPress, so WordPress decides who works on a donation.
// The lock lives in the humble-vessel-donations plugin. Without the plugin nothing is processed.

const LOCKS = "/wp-json/humble-vessel/v1/locks";
/** Longer than any request may run (maxDuration is 60), so a lock outlives the work it protects. */
const TTL_SECONDS = 90;
const WORK_LIMIT_MS = 45_000;
const WAIT_MS = 10_000;
const POLL_MS = 250;

export type Lease = {
  /** True if another request was working on this when we arrived. */
  waited: boolean;
  /** Call before each step that must not overlap with another request. */
  check: () => void;
};

const busy = () =>
  new PublicError(503, "in_progress", "This donation is still being processed. Please wait two minutes and try again.");

export async function withLock<T>(name: string, work: (lease: Lease) => Promise<T>): Promise<T> {
  const owner = randomUUID();
  const started = Date.now();
  let waited = false;
  let acquiredAt = Date.now();

  for (;;) {
    acquiredAt = Date.now();
    const { data } = await wpFetch(LOCKS, {
      method: "POST",
      body: JSON.stringify({ name, owner, ttl: TTL_SECONDS }),
    });
    if (data?.records_private !== true) {
      logEvent("donation_storage_not_private");
      if (data?.acquired === true) await release(name, owner);
      throw storageUnavailable();
    }
    if (data.acquired === true) break;
    waited = true;
    if (Date.now() - started > WAIT_MS) throw busy();
    await sleep(POLL_MS);
  }

  const check = () => {
    if (Date.now() - acquiredAt > WORK_LIMIT_MS) throw busy();
  };

  let settled = true;
  try {
    return await work({ waited, check });
  } catch (error) {
    // WordPress may still be finishing a write that timed out. Let the lock expire instead of
    // letting a retry start beside it.
    if (error instanceof UnsettledWriteError) settled = false;
    throw error;
  } finally {
    if (settled) await release(name, owner);
  }
}

async function release(name: string, owner: string) {
  try {
    await wpFetch(`${LOCKS}/release`, { method: "POST", body: JSON.stringify({ name, owner }) });
  } catch {
    logEvent("lock_not_released"); // It expires by itself.
  }
}
