import { initiateHandler } from "@/lib/donation-routes";

export const runtime = "nodejs";
export const maxDuration = 60; // Must stay below the lock time in lib/donation-lock.ts
export const dynamic = "force-dynamic";

export const POST = initiateHandler("mobile_money");
