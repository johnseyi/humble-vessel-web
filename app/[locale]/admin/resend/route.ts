import { NextResponse } from "next/server";
import { assertStaff } from "@/lib/admin-auth";
import { parseReference, resendInstructions } from "@/lib/donations";
import { errorResponse, readJsonObject } from "@/lib/errors";

export const runtime = "nodejs";
export const maxDuration = 60; // Must stay below the lock time in lib/donation-lock.ts

/**
 * Staff only. Body: { reference, force? }
 * The recipient and contents come from the stored record. `force` sends again if already sent.
 */
export async function POST(req: Request) {
  try {
    assertStaff(req, "resend");
    const body = await readJsonObject(req);
    const email = await resendInstructions(parseReference(body.reference), {
      force: body.force === true,
      expectedEmail: body.email, // Older callers also send an address. It must match the record.
    });
    return NextResponse.json({ ok: true, email });
  } catch (error) {
    return errorResponse(error);
  }
}
