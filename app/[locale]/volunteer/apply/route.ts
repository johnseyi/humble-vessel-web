export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { PublicError, errorResponse, notConfigured } from "@/lib/errors";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const wpBase = process.env.WP_URL?.replace(/\/$/, "");
    if (!wpBase) throw notConfigured();

    const url = `${wpBase}/wp-json/hv/v1/volunteer`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // If later you add a shared secret, include it here as e.g. "X-HV-Token": process.env.HV_VOLUNTEER_TOKEN!
      },
      body: JSON.stringify({
        first: body.first,
        last: body.last,
        email: body.email,
        phone: body.phone,
        interest: body.interest,
        message: body.message,
      }),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok || !data?.ok) {
      throw new PublicError(502, "not_submitted", "We could not submit your application. Please try again later.");
    }

    // You can also trigger a separate thank-you email here if you like

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
