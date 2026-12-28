import { pdfHandler } from "@/lib/donation-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = pdfHandler("mobile_money");
