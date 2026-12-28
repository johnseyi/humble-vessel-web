import { NextResponse } from "next/server";
import { ADMIN_COOKIE, tokenAllows } from "@/lib/admin-auth";
import { PublicError, errorResponse } from "@/lib/errors";
import { clientIp, enforceLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_PATH = "/en/admin/reconcile";

function signIn(req: Request, token: string, redirectTo: string) {
  enforceLimit("signIn", clientIp(req));
  if (!token) throw new PublicError(400, "invalid_input", "An access token is required.");

  // Only return to a page on this site.
  const { origin } = new URL(req.url);
  let target = new URL(DEFAULT_PATH, origin);
  try {
    const requested = new URL(redirectTo, origin);
    if (requested.origin === origin) target = requested;
  } catch {
    // keep the default
  }

  const res = NextResponse.redirect(target, 303);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  if (tokenAllows(token, "read")) {
    res.cookies.set(ADMIN_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24, // 1 day
    });
  }
  return res;
}

/** Sign-in form. Keeps the token out of URLs and access logs. */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    return signIn(req, String(form.get("token") || "").trim(), String(form.get("redirect") || ""));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Supports existing staff bookmarks. Prefer the form. */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    return signIn(req, (searchParams.get("token") || "").trim(), searchParams.get("redirect") || "");
  } catch (error) {
    return errorResponse(error);
  }
}
