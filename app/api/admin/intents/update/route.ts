import { NextResponse } from "next/server";
import { assertStaff } from "@/lib/admin-auth";
import { reconcile } from "@/lib/donations";
import { PublicError, errorResponse, readJsonObject } from "@/lib/errors";
import { DONATION_STATUSES } from "@/lib/wp-intents";

export const runtime = "nodejs";
export const maxDuration = 60; // Must stay below the lock time in lib/donation-lock.ts
export const dynamic = "force-dynamic";

const invalid = (field: string) => new PublicError(400, "invalid_input", `The ${field} is not valid.`);

export async function POST(req: Request) {
  try {
    assertStaff(req, "write"); // auditors cannot update
    const body = await readJsonObject(req);

    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) throw invalid("id");

    const patch: Record<string, string | number> = {};
    if (body.status) {
      const status = DONATION_STATUSES.find((s) => s === body.status);
      if (!status) throw invalid("status");
      patch.status = status;
    }
    if (body.received_ugx !== undefined) {
      const received = body.received_ugx === null || body.received_ugx === "" ? NaN : Number(body.received_ugx);
      if (!Number.isFinite(received) || received < 0) throw invalid("received_ugx");
      patch.received_ugx = received;
    }
    if (body.bank_tx_ref !== undefined) patch.bank_tx_ref = String(body.bank_tx_ref).trim().slice(0, 100);
    if (body.notes !== undefined) patch.notes = String(body.notes).slice(0, 2000);
    if (!Object.keys(patch).length) throw new PublicError(400, "invalid_input", "There is nothing to update.");

    const result = await reconcile(id, patch, {
      allowCorrection: body.allowCorrection === true,
      allowSharedTransaction: body.allowSharedTransaction === true,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
