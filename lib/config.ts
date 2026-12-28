import { logEvent, notConfigured } from "./errors";

// Settings are read when needed, so a missing value disables one feature
// with a clear error and never falls back to an unsafe default.

function required(names: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of names) {
    const value = (process.env[name] || "").trim();
    if (value) values[name] = value;
    else missing.push(name);
  }
  if (missing.length) {
    logEvent("configuration_missing", { names: missing.join(",") });
    throw notConfigured();
  }
  return values;
}

export function wordpressConfig() {
  const env = required(["WP_URL", "WP_BASIC_USER", "WP_BASIC_PASS"]);
  let url: URL;
  try {
    url = new URL(env.WP_URL);
  } catch {
    logEvent("configuration_invalid", { names: "WP_URL" });
    throw notConfigured();
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !isLocal) {
    // Application Passwords must not travel over an unencrypted connection.
    logEvent("configuration_invalid", { names: "WP_URL" });
    throw notConfigured();
  }
  // WordPress displays Application Passwords with spaces that are not significant.
  const password = env.WP_BASIC_PASS.replace(/\s+/g, "");
  return {
    baseUrl: env.WP_URL.replace(/\/+$/, ""),
    authorization: `Basic ${Buffer.from(`${env.WP_BASIC_USER}:${password}`).toString("base64")}`,
    intentsPath: process.env.WP_DONATION_INTENTS_ENDPOINT || "/wp-json/wp/v2/donation-intents",
  };
}

export function mailConfig() {
  const env = required(["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "FROM_EMAIL"]);
  return {
    host: env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    fromEmail: env.FROM_EMAIL,
    fromName: process.env.FROM_NAME || "Humble Vessel Foundation & Clinic",
  };
}

export function swiftConfig() {
  const env = required([
    "SWIFT_BANK_NAME",
    "SWIFT_BANK_ADDRESS",
    "SWIFT_SWIFT_BIC",
    "SWIFT_ACCOUNT_NUMBER",
    "SWIFT_BENEFICIARY_NAME",
    "SWIFT_BENEFICIARY_ADDRESS",
  ]);
  return {
    bankName: env.SWIFT_BANK_NAME,
    bankAddress: env.SWIFT_BANK_ADDRESS,
    bic: env.SWIFT_SWIFT_BIC,
    accountNumber: env.SWIFT_ACCOUNT_NUMBER,
    beneficiaryName: env.SWIFT_BENEFICIARY_NAME,
    beneficiaryAddress: env.SWIFT_BENEFICIARY_ADDRESS,
    receiveCurrency: (process.env.SWIFT_RECEIVE_CURRENCY || "UGX").toUpperCase(),
    feeUsd: Number(process.env.SWIFT_FIXED_FEE_USD || 50),
  };
}

/** The clinic's public merchant code, also shown on the donation pages. */
export const merchantCode = () => process.env.AIRTEL_MERCHANT_CODE || "6890724";
