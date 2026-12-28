import { createHash, randomUUID } from "node:crypto";
import { merchantCode, swiftConfig } from "./config";
import { sendInstructionsEmail } from "./donation-email";
import { PublicError, logEvent } from "./errors";
import { enforceLimit } from "./ratelimit";
import {
  createIntent,
  findIntentByReference,
  getIntent,
  updateIntentMeta,
  type IntentItem,
} from "./wp-intents";

export type Method = "mobile_money" | "swift";
export type EmailStatus = "sent" | "already_sent" | "failed" | "not_requested";

export type Donation = {
  id: number;
  reference: string;
  method: Method;
  amount: number;
  currency: string;
  donorEmail: string;
  donorName: string;
  emailSent: boolean;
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
  };
}

export async function findDonation(reference: string, options?: { includeLegacy?: boolean }) {
  const item = await findIntentByReference(reference, options);
  return item && toDonation(item);
}

// Identical requests that overlap on one server share a single result.
const inFlight = new Map<string, Promise<unknown>>();
function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const promise = work().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

async function deliverInstructions(donation: Donation, force = false): Promise<EmailStatus> {
  if (!donation.donorEmail) return "not_requested";
  if (donation.emailSent && !force) return "already_sent";
  if (!EMAIL.test(donation.donorEmail)) return "failed";
  try {
    await sendInstructionsEmail(donation);
  } catch {
    // SMTP errors can contain the recipient, so record only that it happened.
    logEvent("instructions_email_failed", { record: donation.id });
    return "failed";
  }
  try {
    await updateIntentMeta(donation.id, { [EMAIL_SENT_FIELD[donation.method]]: "1" });
  } catch {
    logEvent("email_sent_flag_not_saved", { record: donation.id });
  }
  return "sent";
}

export async function createPledge(input: PledgeInput, clientIp: string) {
  if (input.method === "swift") swiftConfig(); // Do not take a pledge we cannot give bank details for.
  const reference = referenceFor(input);

  const { donation, email } = await once(`pledge:${reference}`, async () => {
    let donation = await findDonation(reference);
    if (!donation) {
      if (input.donorEmail) enforceLimit("recipient", input.donorEmail.toLowerCase());
      const item = await createIntent(
        `${reference} ${input.method.toUpperCase()} ${input.currency} ${input.amount}`,
        {
          amount: input.amount,
          currency: input.currency,
          method: input.method,
          status: input.method === "swift" ? "issued_instructions" : "pending",
          reference,
          phone: "",
          network: input.method === "mobile_money" ? "airtel" : "",
          locale: "en",
          client_ip: clientIp,
          donor_email: input.donorEmail,
          donor_name: input.donorName,
          recurring_cadence: input.cadence,
          ...(input.method === "mobile_money" ? { merchant_code: merchantCode() } : {}),
          notes:
            input.method === "swift"
              ? "SWIFT instructions issued"
              : "Airtel Merchant payment initiated (offline)",
        }
      );
      donation = toDonation(item);
    }
    return { donation, email: await deliverInstructions(donation) };
  });

  if (
    donation.amount !== input.amount ||
    donation.method !== input.method ||
    donation.donorEmail !== input.donorEmail
  ) {
    throw new PublicError(409, "request_conflict", "This request was already used for another donation.");
  }
  return { reference, email };
}

export function resendInstructions(
  reference: string,
  { force = false, expectedEmail }: { force?: boolean; expectedEmail?: unknown } = {}
) {
  return once(`resend:${reference}`, async () => {
    const donation = await findDonation(reference, { includeLegacy: true });
    if (!donation) throw new PublicError(404, "not_found", "No donation record has that reference.");
    if (!donation.donorEmail) {
      throw new PublicError(422, "no_email", "This donation record has no email address.");
    }
    if (expectedEmail !== undefined && expectedEmail !== donation.donorEmail) {
      throw new PublicError(409, "email_mismatch", "Instructions only go to the address on the record.");
    }
    const email = await deliverInstructions(donation, force);
    if (email === "failed") {
      throw new PublicError(502, "email_failed", "The email could not be sent.");
    }
    return email;
  });
}

const PAYMENT_FIELDS = ["status", "received_ugx", "bank_tx_ref"];

/** Once a donation is marked succeeded, its payment details only change with an explicit correction. */
export function reconcile(id: number, patch: Record<string, string | number>, allowCorrection: boolean) {
  const previous = inFlight.get(`reconcile:${id}`) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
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
    return { updated: await updateIntentMeta(id, Object.fromEntries(changed)), changed: true };
  });
  inFlight.set(`reconcile:${id}`, next);
  const clear = () => {
    if (inFlight.get(`reconcile:${id}`) === next) inFlight.delete(`reconcile:${id}`);
  };
  next.then(clear, clear);
  return next;
}
