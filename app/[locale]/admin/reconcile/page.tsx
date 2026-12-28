// app/[locale]/admin/reconcile/page.tsx
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE, tokenAllows } from "@/lib/admin-auth";
import ReconcileClient from "./ReconcileClient";

// app/[locale]/admin/reconcile/page.tsx
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = {
  params: { locale: "en" | "lg" };
  searchParams?: { token?: string };
};

export default async function Page({ params, searchParams }: Props) {
  const urlToken = (searchParams?.token || "").trim();

  // If a token is provided in the URL, hand off to the Route Handler to set the cookie.
  if (tokenAllows(urlToken, "read")) {
    const target = `/${params.locale}/admin/reconcile`; // clean URL
    const authUrl = `/api/admin/auth?token=${encodeURIComponent(
      urlToken
    )}&redirect=${encodeURIComponent(target)}`;
    redirect(authUrl);
  }

  // Otherwise, require an existing cookie
  const cookieStore = await cookies();
  const cookieToken = cookieStore.get(ADMIN_COOKIE)?.value || "";
  const authed = tokenAllows(cookieToken, "read");

  if (!authed) {
    return (
      <main className="max-w-xl mx-auto p-6">
        <h1 className="text-xl font-semibold mb-2">Admin access required</h1>
        <form method="post" action="/api/admin/auth" className="space-y-4">
          <input type="hidden" name="redirect" value={`/${params.locale}/admin/reconcile`} />
          <label className="block text-sm">
            Access token
            <input
              type="password"
              name="token"
              required
              autoComplete="current-password"
              className="mt-1 w-full px-4 py-2 border rounded-2xl"
            />
          </label>
          <button type="submit" className="px-3 py-2 border rounded-md">
            Sign in
          </button>
        </form>
      </main>
    );
  }

  return <ReconcileClient locale={params.locale} />;
}
