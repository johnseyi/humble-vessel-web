import { NextResponse } from "next/server";
import { donationPdf, pdfFilename } from "./donation-pdf";
import { createPledge, findDonation, parsePledge, parseReference, type Method } from "./donations";
import { PublicError, errorResponse, readJsonObject } from "./errors";
import { clientIp, enforceLimit } from "./ratelimit";

export const initiateHandler = (method: Method) => async (req: Request) => {
  try {
    const ip = clientIp(req);
    enforceLimit("donation", ip);
    const pledge = parsePledge(method, await readJsonObject(req));
    return NextResponse.json({ ok: true, ...(await createPledge(pledge, ip)) });
  } catch (error) {
    return errorResponse(error);
  }
};

/** Anyone holding a reference can download its instructions, so the donor's name is left out. */
export const pdfHandler = (method: Method) => async (req: Request) => {
  try {
    enforceLimit("document", clientIp(req));
    const reference = parseReference((await readJsonObject(req)).reference);
    const donation = await findDonation(reference);
    if (!donation || donation.method !== method) {
      throw new PublicError(404, "not_found", "We could not find that donation reference.");
    }
    return new NextResponse(new Uint8Array(await donationPdf(donation)), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${pdfFilename(donation)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
};
