import { initiateHandler } from "@/lib/donation-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = initiateHandler("mobile_money");
