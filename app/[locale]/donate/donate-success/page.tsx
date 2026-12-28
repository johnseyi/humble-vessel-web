// SERVER COMPONENT (no "use client")

import type { Metadata } from "next";
import { findDonation, parseReference } from "@/lib/donations";
import SuccessClient, { type Confirmation } from "./SuccessClient";

// The address contains a payment reference, so keep it out of search results and other sites' logs.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// Configure on the server file (valid in Next 15)
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Reads the stored record, so the page never confirms a donation from its web address alone. */
async function confirm(ref: unknown): Promise<Confirmation> {
  let reference = "";
  try {
    reference = parseReference(ref);
  } catch {
    return { state: "not_found" };
  }
  try {
    const donation = await findDonation(reference);
    if (!donation) return { state: "not_found" };
    const { method, amount, currency } = donation;
    return { state: "recorded", reference, method, amount, currency };
  } catch {
    return { state: "unavailable", reference };
  }
}

export default async function DonateSuccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <SuccessClient confirmation={await confirm((await searchParams).ref)} />;
}
