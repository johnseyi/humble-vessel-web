import { NextResponse } from "next/server";

/** An error whose message is safe to show to the person who made the request. */
export class PublicError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PublicError";
    this.status = status;
    this.code = code;
  }
}

export const storageUnavailable = () =>
  new PublicError(
    503,
    "storage_unavailable",
    "We could not reach our donation records, so nothing was confirmed. Please try again later or contact us."
  );

export const notConfigured = () =>
  new PublicError(503, "not_configured", "This service is temporarily unavailable. Please contact us.");

/** Logs an event code only. Never pass donor details, request bodies or upstream responses. */
export function logEvent(event: string, detail: Record<string, string | number> = {}) {
  console.error("[humble-vessel]", event, detail);
}

export function errorResponse(error: unknown) {
  if (error instanceof PublicError) {
    return NextResponse.json(
      { ok: false, code: error.code, error: error.message },
      { status: error.status, headers: { "Cache-Control": "no-store" } }
    );
  }
  logEvent("unexpected_error", { type: error instanceof Error ? error.name : typeof error });
  return NextResponse.json(
    { ok: false, code: "internal_error", error: "Something went wrong. Please try again." },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  );
}

const MAX_BODY_CHARS = 10_000;

export async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new PublicError(413, "too_large", "The request is too large.");
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // handled below
  }
  throw new PublicError(400, "invalid_request", "The request is not valid.");
}
