import { createHash, randomUUID } from "node:crypto";
import { merchantCode, swiftConfig } from "./config";
import { sendInstructionsEmail } from "./donation-email";
import { withLock, type Lease } from "./donation-lock";
import { PublicError, logEvent } from "./errors";
import { DeliveryUnknownError } from "./mailer";
import { enforceLimit } from "./ratelimit";
import {
  createIntent,
  findIntentByReference,
  findInterruptedIntent,
  findOthersWithBankReference,
  getIntent,
  updateIntentMeta,
  type IntentItem,
} from "./wp-intents";

export type Method = "mobile_money" | "swift";
export type EmailStatus = "sent" | "already_sent" | "unconfirmed" | "failed" | "not_requested";

export type Donation = {
  id: number;
  reference: string;
  method: Method;
  amount: number;
  currency: string;
  donorEmail: string;
  donorName: string;
  emailSent: boolean;
  /** An earlier attempt stopped before its result was known. */
  emailUnconfirmed: boolean;
};

const CADENCES = ["one_time", "weekly", "biweekly", "monthly"];
const RULES = {
  mobile_money: { currency: "UGX", min: 1, max: 1_000_000_000, decimals: 0 },
  swift: { currency: "USD", min: 100, max: 10_000_000, decimals: 2 },
} as const;
const EMAIL_SENT_FIELD = { mobile_money: "mm_email_sent", swift: "swift_email_sent" } as const;

const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,49}$/;
const REQUEST_ID = /^[A-Za-z0-9-]{16,64}$/;

const invalid = (message: string) => new PublicError(400, "invalid_input", message);

/** Names appear in email and PDFs, so remove line breaks and drop anything that looks like a link. */
export function cleanName(value: unknown) {
  if (typeof value !== "string") return "";
  const name = value.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return /https?:|www\.|\/\/|\S\.\S{2,}/i.test(name) ? "" : name;
}

export function parseReference(value: unknown) {
  if (typeof value !== "string" || !REFERENCE.test(value)) {
    throw invalid("The payment reference is not valid.");
  }
  return value;
}

type PledgeInput = {
  method: Method;
  amount: number;
  currency: string;
  donorEmail: string;
  donorName: string;
  cadence: string;
  requestId: string;
};

export function parsePledge(method: Method, body: Record<string, unknown>): PledgeInput {
  const rule = RULES[method];

  const amount =
    typeof body.amount === "number" || typeof body.amount === "string" ? Number(body.amount) : NaN;
  const factor = 10 ** rule.decimals;
  if (
    !Number.isFinite(amount) ||
    amount < rule.min ||
    amount > rule.max ||
    Math.abs(amount * factor - Math.round(amount * factor)) > 1e-6
  ) {
    throw invalid(
      method === "swift"
        ? "International donations must be at least $100."
        : "Please enter a valid amount in whole shillings."
    );
  }

  if (body.currency !== undefined && body.currency !== rule.currency) {
    throw invalid(`This donation method only accepts ${rule.currency}.`);
  }

  const donorEmail = typeof body.donorEmail === "string" ? body.donorEmail.trim() : "";
  if (donorEmail ? !EMAIL.test(donorEmail) || donorEmail.length > 254 : method === "swift") {
    throw invalid("Please enter a valid email address.");
  }

  const cadence = body.cadence === undefined ? "one_time" : body.cadence;
  if (typeof cadence !== "string" || !CADENCES.includes(cadence)) {
    throw invalid("Please choose a valid donation frequency.");
  }

  if (
    body.requestId !== undefined &&
    (typeof body.requestId !== "string" || !REQUEST_ID.test(body.requestId))
  ) {
    throw invalid("The request is not valid.");
  }

  return {
    method,
    amount,
    currency: rule.currency,
    donorEmail,
    donorName: cleanName(body.donorName),
    cadence,
    requestId: (body.requestId as string) || randomUUID(),
  };
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The same request always gives the same reference, so a retry finds the record it already made. */
function referenceFor({ method, requestId }: PledgeInput) {
  const prefix =
    method === "swift"
      ? process.env.SWIFT_REFERENCE_PREFIX || "HV-"
      : process.env.MOBILE_REFERENCE_PREFIX || "HV-MM-";
  const digest = createHash("sha256").update(`${method}:${requestId}`).digest();
  return prefix + Array.from(digest.subarray(0, 10), (byte) => ALPHABET[byte % 32]).join("");
}

export function toDonation(item: IntentItem): Donation {
  const meta = item.meta || {};
  const amount = Number(meta.amount);
  if (
    (meta.method !== "mobile_money" && meta.method !== "swift") ||
    !REFERENCE.test(String(meta.reference || "")) ||
    !(amount > 0) ||
    !/^[A-Z]{3}$/.test(String(meta.currency || ""))
  ) {
    throw new PublicError(422, "incomplete_record", "This donation record is incomplete.");
  }
  const method: Method = meta.method;
  const sent = meta[EMAIL_SENT_FIELD[method]];
  return {
    id: item.id,
    reference: String(meta.reference),
    method,
    amount,
    currency: String(meta.currency),
    donorEmail: String(meta.donor_email || "").trim(),
    donorName: cleanName(meta.donor_name),
    emailSent: sent === true || sent === 1 || sent === "1",
    emailUnconfirmed: meta.email_state === "sending",
  };
}

export async function findDonation(reference: string) {
  const item = await findIntentByReference(reference);
  return item && toDonation(item);
}

/**
 * Sends the instructions at most once. The attempt is recorded before sending, so if it is cut off
 * a later request reports "unconfirmed" and does not send a second copy. Call while holding the lock.
 */
async function deliverInstructions(donation: Donation, lease: Lease, force = false): Promise<EmailStatus> {
  if (!donation.donorEmail) return "not_requested";
  if (!force) {
    if (donation.emailSent) return "already_sent";
    if (donation.emailUnconfirmed) return "unconfirmed";
  }
  if (!EMAIL.test(donation.donorEmail)) return "failed";

  let started = false;
  try {
    await sendInstructionsEmail(donation, async () => {
      lease.check();
      started = true;
      await updateIntentMeta(donation.id, { email_state: "sending" });
      lease.check();
    });
  } catch (error) {
    // SMTP errors can contain the recipient, so record only what happened.
    if (error instanceof DeliveryUnknownError) {
      logEvent("instructions_email_unconfirmed", { record: donation.id });
      return "unconfirmed";
    }
    logEvent("instructions_email_failed", { record: donation.id });
    if (started) await saveEmailState(donation, { email_state: "failed" });
    return "failed";
  }
  await saveEmailState(donation, { email_state: "sent", [EMAIL_SENT_FIELD[donation.method]]: "1" });
  return "sent";
}

/** If this fails the record stays at "sending", which also prevents a second copy. */
async function saveEmailState(donation: Donation, state: Record<string, string>) {
  try {
    await updateIntentMeta(donation.id, state);
  } catch {
    logEvent("email_state_not_saved", { record: donation.id });
  }
}

/**
 * Returns the record for this request, creating it if needed. A record that was cut off while being
 * saved is completed, without changing any detail it already has.
 */
async function storePledge(input: PledgeInput, reference: string, lease: Lease): Promise<IntentItem> {
  const title = `${reference} ${input.method.toUpperCase()} ${input.currency} ${input.amount}`;
  const details = {
    amount: input.amount,
    currency: input.currency,
    method: input.method,
    status: input.method === "swift" ? "issued_instructions" : "pending",
    reference,
    network: input.method === "mobile_money" ? "airtel" : "",
    locale: "en",
    donor_email: input.donorEmail,
    donor_name: input.donorName,
    recurring_cadence: input.cadence,
    ...(input.method === "mobile_money" ? { merchant_code: merchantCode() } : {}),
    notes:
      input.method === "swift" ? "SWIFT instructions issued" : "Airtel Merchant payment initiated (offline)",
  };

  const existing =
    (await findIntentByReference(reference)) || (await findInterruptedIntent(title, reference));
  lease.check();
  if (!existing) {
    if (input.donorEmail) enforceLimit("recipient", input.donorEmail.toLowerCase());
    return createIntent(title, details);
  }

  const missing = Object.entries(details).filter(([key, value]) => value && !existing.meta?.[key]);
  if (!missing.length || existing.title?.rendered !== title) return existing;
  logEvent("interrupted_record_completed", { record: existing.id });
  return updateIntentMeta(existing.id, Object.fromEntries(missing));
}

export async function createPledge(input: PledgeInput) {
  if (input.method === "swift") swiftConfig(); // Do not take a pledge we cannot give bank details for.
  const reference = referenceFor(input);

  return withLock(`donation:${reference}`, async (lease) => {
    const donation = toDonation(await storePledge(input, reference, lease));
    if (
      donation.amount !== input.amount ||
      donation.method !== input.method ||
      donation.donorEmail !== input.donorEmail
    ) {
      throw new PublicError(409, "request_conflict", "This request was already used for another donation.");
    }
    return { reference, email: await deliverInstructions(donation, lease) };
  });
}

export function resendInstructions(
  reference: string,
  { force = false, expectedEmail }: { force?: boolean; expectedEmail?: unknown } = {}
) {
  return withLock(`donation:${reference}`, async (lease) => {
    const donation = await findDonation(reference);
    if (!donation) throw new PublicError(404, "not_found", "No donation record has that reference.");
    if (!donation.donorEmail) {
      throw new PublicError(422, "no_email", "This donation record has no email address.");
    }
    if (expectedEmail !== undefined && expectedEmail !== donation.donorEmail) {
      throw new PublicError(409, "email_mismatch", "Instructions only go to the address on the record.");
    }
    // If a second staff member asked at the same moment, the first request has just sent it.
    const email = await deliverInstructions(donation, lease, force && !(lease.waited && donation.emailSent));
    if (email === "failed") throw new PublicError(502, "email_failed", "The email could not be sent.");
    if (email === "unconfirmed") {
      throw new PublicError(
        409,
        "email_unconfirmed",
        "An earlier email may have been delivered. Check with the donor, then send force to try again."
      );
    }
    return email;
  });
}

const PAYMENT_FIELDS = ["status", "received_ugx", "bank_tx_ref"];

type ReconcileOptions = {
  /** Change the payment details of a donation already marked succeeded. */
  allowCorrection?: boolean;
  /** Accept one bank transaction that covers several donations. */
  allowSharedTransaction?: boolean;
};

export function reconcile(
  id: number,
  patch: Record<string, string | number>,
  { allowCorrection, allowSharedTransaction }: ReconcileOptions = {}
) {
  return withLock(`record:${id}`, async (lease) => {
    const current = await getIntent(id);
    const changed = Object.entries(patch).filter(
      ([key, value]) => String(current.meta?.[key] ?? "") !== String(value)
    );
    if (!changed.length) return { updated: current, changed: false };
    if (
      current.meta?.status === "succeeded" &&
      !allowCorrection &&
      changed.some(([key]) => PAYMENT_FIELDS.includes(key))
    ) {
      throw new PublicError(
        409,
        "already_reconciled",
        "This donation is already marked as succeeded. Send allowCorrection to change it."
      );
    }
    const save = async () => {
      lease.check();
      return { updated: await updateIntentMeta(id, Object.fromEntries(changed)), changed: true };
    };

    const bankReference = changed.find(([key]) => key === "bank_tx_ref")?.[1];
    if (!bankReference || allowSharedTransaction) return save();

    const digest = createHash("sha256").update(String(bankReference).toLowerCase()).digest("hex");
    return withLock(`bank:${digest}`, async () => {
      if ((await findOthersWithBankReference(id, String(bankReference))).length) {
        throw new PublicError(
          409,
          "duplicate_transaction",
          "Another donation already uses this bank reference. Send allowSharedTransaction if one payment covers both."
        );
      }
      return save();
    });
  });
}
