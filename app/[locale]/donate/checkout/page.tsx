"use client";

import React, { Suspense, useRef, useState } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import Section from "@/components/Section";
import Button from "@/components/Button";

type Cadence = "one_time" | "weekly" | "biweekly" | "monthly";
type Tab = "local" | "intl";

async function safeJson(res: Response) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function extractErrorMessage(data: any): string | null {
  if (!data) return null;
  if (typeof data === "string") return data;
  if (data.error) return String(data.error);
  if (data.message) return String(data.message);
  return null;
}

/** Saves the instructions PDF. The next page offers the download again if this fails. */
async function downloadPdf(kind: "mobile-money" | "swift", reference: string) {
  try {
    const res = await fetch(`/api/payments/${kind}/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference }),
    });
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `HumbleVessel_${kind === "swift" ? "SWIFT" : "Airtel"}_${reference}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

function CheckoutInner() {
  const sp = useSearchParams();
  const pathname = usePathname() || "/en";
  const locale = (pathname.split("/")[1] || "en") as "en" | "lg";

  const tab = (sp.get("tab") as Tab) || "local";
  const amountRaw = sp.get("amount");
  const amount = amountRaw ? Number(amountRaw) : 0;

  const cadence =
    (sp.get("cadence") as Cadence) ||
    "one_time";

  // Local
  const [donorEmailLocal, setDonorEmailLocal] = useState("");

  // Swift
  const [donorName, setDonorName] = useState("");
  const [donorEmail, setDonorEmail] = useState("");

  // Consent
  const [consent, setConsent] = useState(false);

  const [loading, setLoading] = useState(false);

  // Retrying the same details reuses one ID, so the server never records the donation twice.
  const lastRequest = useRef({ details: "", id: "" });
  const requestIdFor = (details: string) => {
    if (lastRequest.current.details !== details) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      lastRequest.current = { details, id };
    }
    return lastRequest.current.id;
  };

  const initiate = async (kind: "mobile-money" | "swift", details: object) => {
    const requestId = requestIdFor(JSON.stringify([kind, details]));
    try {
      const res = await fetch(`/api/payments/${kind}/initiate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...details, requestId }),
      });
      return { ok: res.ok, data: await safeJson(res) };
    } catch {
      return { ok: false, data: null };
    }
  };

  const proceed = async (): Promise<void> => {
    if (loading) return;
    setLoading(true);

    if (!amount || Number.isNaN(amount) || amount <= 0) {
      alert(locale === "lg"
        ? "Omuwendo gw'ensimbi tegusoboka. Ddayo olonde omuwendo."
        : "Invalid amount. Please go back and choose an amount."
      );
      setLoading(false);
      return;
    }

    if (!consent) {
      alert(locale === "lg"
        ? "Bambi kaakasa nti okkiriza okutereka amawulire go okufuna risiti."
        : "Please agree to the privacy statement so we can store your details for receipts."
      );
      setLoading(false);
      return;
    }

    // ───────── LOCAL ─────────
    if (tab === "local") {
      if (donorEmailLocal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmailLocal)) {
        alert(locale === "lg"
          ? "Teeka email entuufu oba leka ekifo kino nga tekijjudde."
          : "Please enter a valid email or leave it blank."
        );
        setLoading(false);
        return;
      }

      const { ok, data } = await initiate("mobile-money", {
        amount,
        currency: "UGX",
        donorEmail: donorEmailLocal || undefined,
        cadence,
      });

      if (!ok) {
        alert(
          extractErrorMessage(data) ||
          (locale === "lg" ? "Wabaddewo ekizibu. Gezaako nate." : "Something went wrong. Please try again.")
        );
        setLoading(false);
        return;
      }

      if (!data?.reference) {
        alert(locale === "lg"
          ? "Server tewaddemu reference. Gezaako nate."
          : "Server did not return a reference. Please try again."
        );
        setLoading(false);
        return;
      }

      await downloadPdf("mobile-money", data.reference);

      window.location.href =
        `/${locale}/donate/donate-success?ref=${encodeURIComponent(data.reference)}` +
        `&email=${encodeURIComponent(data.email || "")}`;

      return;
    }

    // ───────── SWIFT ─────────
    if (!donorEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmail)) {
      alert(locale === "lg"
        ? "Bambi teeka email entuufu okufuna PDF/risiti yo."
        : "Please enter a valid email for your PDF/receipt."
      );
      setLoading(false);
      return;
    }

    const { ok, data } = await initiate("swift", {
      amount,
      currency: "USD",
      donorName,
      donorEmail,
      cadence,
    });

    if (!ok) {
      alert(
        extractErrorMessage(data) ||
        (locale === "lg" ? "Wabaddewo ekizibu. Gezaako nate." : "Something went wrong. Please try again.")
      );
      setLoading(false);
      return;
    }

    if (!data?.reference) {
      alert(locale === "lg"
        ? "Server tewaddemu reference. Gezaako nate."
        : "Server did not return a reference. Please try again."
      );
      setLoading(false);
      return;
    }

    await downloadPdf("swift", data.reference);

    window.location.href =
      `/${locale}/donate/donate-success?ref=${encodeURIComponent(data.reference)}` +
      `&email=${encodeURIComponent(data.email || "")}`;

    return;
  };

  return (
    <main>
      <Section title={locale === "lg" ? "Kakasa olw'okuwaayo ensasula" : "Confirm your donation"}>
        <div className="max-w-xl p-6 space-y-6 border rounded-2xl">

          {/* Amount */}
          <div>
            <p className="text-sm opacity-80">{locale === "lg" ? "Omuwendo" : "Amount"}</p>
            <p className="text-2xl font-semibold">
              {tab === "intl" ? `$${amount}` : `UGX ${amount.toLocaleString()}`}
            </p>
          </div>

          {/* LOCAL */}
          {tab === "local" && (
            <div className="space-y-3">
              <div className="px-4 py-3 text-sm border rounded-xl bg-gray-50">
                <p className="font-medium">Airtel Money (Merchant Code)</p>
                <p className="mt-2 text-sm">
                  <b>Merchant Code:</b> 6890724
                </p>
              </div>

              <div>
                <label className="block mb-1 text-sm">
                  {locale === "lg" ? "Email (okufuna PDF ne risiti)" : "Donor email (for PDF/receipt)"}
                </label>
                <input
                  type="email"
                  className="w-full px-4 py-2 border rounded-2xl"
                  placeholder="you@example.com"
                  value={donorEmailLocal}
                  onChange={(e) => setDonorEmailLocal(e.target.value)}
                />
              </div>
            </div>
          )}

          {/* INTERNATIONAL */}
          {tab === "intl" && (
            <div className="space-y-3">
              <div>
                <label className="block mb-1 text-sm">{locale === "lg" ? "Erinnya" : "Donor name"}</label>
                <input
                  className="w-full px-4 py-2 border rounded-2xl"
                  value={donorName}
                  onChange={(e) => setDonorName(e.target.value)}
                />
              </div>

              <div>
                <label className="block mb-1 text-sm">{locale === "lg" ? "Email" : "Donor email"}</label>
                <input
                  type="email"
                  className="w-full px-4 py-2 border rounded-2xl"
                  value={donorEmail}
                  onChange={(e) => setDonorEmail(e.target.value)}
                />
              </div>
            </div>
          )}

          {/* Consent */}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={consent}
              onChange={() => setConsent((v) => !v)}
              className="mt-0.5"
            />
            <span>
              {locale === "lg"
                ? "Nkakasa nti nkiriza okutereka amawulire gange okuddiza risiti n'okukola lipooti y’ensasula."
                : "I agree that my details may be stored to issue receipts and reconcile donations."}
            </span>
          </label>

          <Button onClick={proceed} disabled={loading}>
            {loading ? (locale === "lg" ? "Okutambuza…" : "Processing…") : (locale === "lg" ? "Genda mumaaso" : "Proceed")}
          </Button>
        </div>
      </Section>
    </main>
  );
}

export default function DonateCheckoutPage() {
  return (
    <Suspense fallback={<div className="p-6">Loading checkout…</div>}>
      <CheckoutInner />
    </Suspense>
  );
}
