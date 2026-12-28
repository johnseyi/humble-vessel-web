// app/[locale]/donate/donate-success/SuccessClient.tsx (or similar)
"use client";

import { Suspense } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import Link from "next/link";
import Button from "@/components/Button";

export type Confirmation =
  | {
      state: "recorded";
      reference: string;
      method: "mobile_money" | "swift";
      amount: number;
      currency: string;
    }
  | { state: "unavailable"; reference: string }
  | { state: "not_found" };

// English is shown in both languages until these messages have a reviewed Luganda translation.
const notices = {
  emailFailed:
    "We recorded your donation, but could not confirm that your instructions were emailed. Please download the PDF below and keep your payment reference.",
  unavailable:
    "We can’t confirm this donation right now because our records are unavailable. Please do not send a payment yet. Keep your reference and try again later, or contact us on WhatsApp.",
  unconfirmedTitle: "We couldn’t confirm your donation",
  pdfFailed: "We couldn’t prepare the PDF. Please try again later or contact us on WhatsApp.",
};

const dict = {
  en: {
    title: "Thank you for your donation",
    mmIntro: "Please complete your payment using Airtel Money.",
    mmSteps: [
      "Dial *185# on your Airtel line.",
      "Choose Pay Bill / Merchant.",
      "Enter Merchant Code: 6890724.",
      "Enter amount exactly as pledged.",
      "Enter Payment Reference as provided.",
      "Confirm and complete the payment on your phone.",
    ],
    downloadAirtel: "Download Airtel Instructions (PDF)",
    swiftIntro:
      "Please make your transfer using the details in the SWIFT instructions PDF. We’ve emailed you a copy. Please include the payment reference exactly as shown.",
    downloadSwift: "Download SWIFT Instructions (PDF)",
    help: "Need help? Contact us on WhatsApp:",
    noCtx: "We couldn’t find your donation details on this page.",
    goHome: "Go to Donate",
  },
  lg: {
    title: "Webale nnyo olw’okuwaayo ensasula yo",
    mmIntro: "Bambi maliriza ensasula nga okozesa Airtel Money.",
    mmSteps: [
      "Cakula *185# ku layini yo eya Airtel.",
      "Londa Pay Bill / Merchant.",
      "Teeka Merchant Code: 6890724.",
      "Teeka omuwendo ng’ogusuubiza.",
      "Teeka Payment Reference nga bwe baakuwadde.",
      "Kakasa olwo omulimu gumalirizibwe ku ssimu yo.",
    ],
    downloadAirtel: "Wanula Airtel PDF (Ebiteekateeka)",
    swiftIntro:
      "Tukuweerezze PDF ya SWIFT mu email. Bambi teekamu Payment Reference nga bwe kiri mu PDF.",
    downloadSwift: "Wanula SWIFT PDF",
    help: "Oyetaaga obuyambi? Tuukirira ku WhatsApp:",
    noCtx: "Tetusobodde kufuna ebikwata ku nsasula yo ku muko guno.",
    goHome: "Ddayo ku Donate",
  },
};

function Inner({ confirmation }: { confirmation: Confirmation }) {
  const sp = useSearchParams();
  const pathname = usePathname() || "/en";
  const locale = (pathname.split("/")[1] || "en") as "en" | "lg";
  const t = dict[locale];

  const emailFailed = ["failed", "unconfirmed"].includes(sp.get("email") || "");

  const whatsapp = process.env.NEXT_PUBLIC_ORG_WHATSAPP || "+256 774 381 886";

  const langHref = (targetLocale: "en" | "lg") => {
    const parts = pathname.split("/").slice(2); // after locale
    const base = `/${targetLocale}/${parts.join("/")}`.replace(/\/+$/, "");
    const qs = new URLSearchParams(sp.toString());
    const q = qs.toString();
    return q ? `${base}?${q}` : base;
  };

  const downloadPdf = async (kind: "mobile-money" | "swift", reference: string) => {
    try {
      const res = await fetch(`/api/payments/${kind}/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference }),
      });
      if (!res.ok) throw new Error("PDF unavailable");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `HumbleVessel_${kind === "swift" ? "SWIFT" : "Airtel"}_${reference}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert(notices.pdfFailed);
    }
  };

  // Never thank the donor for a donation we cannot find.
  if (confirmation.state !== "recorded") {
    return (
      <main className="max-w-2xl mx-auto p-6">
        <div className="flex items-center gap-3 mb-4">
          <Link
            href={langHref("en")}
            className={locale === "en" ? "font-bold underline" : "underline"}
          >
            EN
          </Link>
          <span>·</span>
          <Link
            href={langHref("lg")}
            className={locale === "lg" ? "font-bold underline" : "underline"}
          >
            LG
          </Link>
        </div>

        <h1 className="text-2xl font-bold mb-3">{notices.unconfirmedTitle}</h1>
        <div className="p-4 border rounded-xl bg-yellow-50">
          {confirmation.state === "unavailable" ? (
            <>
              <p>{notices.unavailable}</p>
              <p className="mt-2 text-sm">
                <b>Ref:</b> {confirmation.reference}
              </p>
              <a href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`} className="underline">
                {whatsapp}
              </a>
            </>
          ) : (
            t.noCtx
          )}
          <div className="mt-3">
            <Link href={`/${locale}/donate`} className="underline">
              {t.goHome}
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { method, reference, amount, currency } = confirmation;
  const formattedAmount = amount.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  return (
    <main className="max-w-2xl mx-auto p-6">
      <div className="flex items-center gap-3 mb-4">
        <Link
          href={langHref("en")}
          className={locale === "en" ? "font-bold underline" : "underline"}
        >
          EN
        </Link>
        <span>·</span>
        <Link
          href={langHref("lg")}
          className={locale === "lg" ? "font-bold underline" : "underline"}
        >
          LG
        </Link>
      </div>

      <h1 className="text-2xl font-bold mb-4">{t.title}</h1>

      {emailFailed && (
        <div className="p-4 mb-4 border rounded-xl bg-yellow-50">{notices.emailFailed}</div>
      )}

      <div className="p-4 border rounded-xl bg-gray-50 space-y-3">
        {method === "mobile_money" ? (
          <>
            <p className="mb-1">{t.mmIntro}</p>
            <ul className="list-disc ml-6 space-y-1 text-sm">
              {t.mmSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
              <li>
                <b>Ref:</b> {reference} &nbsp;•&nbsp; <b>{currency}</b>{" "}
                {formattedAmount}
              </li>
            </ul>
            <div className="pt-2">
              <Button onClick={() => downloadPdf("mobile-money", reference)}>{t.downloadAirtel}</Button>
            </div>
          </>
        ) : (
          <>
            {!emailFailed && <p className="mb-2">{t.swiftIntro}</p>}
            <p className="text-sm">
              <b>Ref:</b> {reference} &nbsp;•&nbsp; <b>{currency}</b>{" "}
              {formattedAmount}
            </p>
            <div className="pt-2">
              <Button onClick={() => downloadPdf("swift", reference)}>{t.downloadSwift}</Button>
            </div>
          </>
        )}

        <div className="pt-4 text-xs opacity-70 border-t mt-4">
          {t.help}{" "}
          <a
            href={`https://wa.me/${whatsapp.replace(/\D/g, "")}`}
            className="underline"
          >
            {whatsapp}
          </a>
        </div>
      </div>
    </main>
  );
}

export default function SuccessClient({ confirmation }: { confirmation: Confirmation }) {
  return (
    <Suspense fallback={<div className="max-w-2xl mx-auto p-6">Loading…</div>}>
      <Inner confirmation={confirmation} />
    </Suspense>
  );
}
