import { merchantCode, swiftConfig } from "./config";
import { donationPdf, pdfFilename } from "./donation-pdf";
import type { Donation } from "./donations";
import { sendMail } from "./mailer";

/** Builds and sends the payment instructions using only the stored donation record. */
export async function sendInstructionsEmail(donation: Donation, beforeSend: () => Promise<void>) {
  const { subject, text } = donation.method === "swift" ? swiftMessage(donation) : airtelMessage(donation);
  await sendMail({
    to: donation.donorEmail,
    subject,
    text,
    attachments: [
      {
        filename: pdfFilename(donation),
        content: await donationPdf(donation, donation.donorName),
        contentType: "application/pdf",
      },
    ],
  }, beforeSend);
}

function airtelMessage({ donorName, amount, currency, reference }: Donation) {
  return {
    subject: `Your Airtel Money Instructions (Ref ${reference})`,
    text: `
Hello ${donorName || "Friend"},

Thank you for supporting Humble Vessel Foundation & Clinic.

Airtel Money (Merchant Pay) Instructions:
1) Dial *185# on your Airtel line
2) Choose Pay Bill / Merchant
3) Enter Merchant Code: ${merchantCode()}
4) Enter amount: ${currency} ${amount}
5) Enter Payment Reference: ${reference}
6) Confirm and complete on your phone

We’ve attached a PDF copy.

If you need help, reply to this email or WhatsApp us.

With gratitude,
Humble Vessel Foundation & Clinic
`.trim(),
  };
}

function swiftMessage({ donorName, reference }: Donation) {
  const { receiveCurrency, feeUsd } = swiftConfig();
  return {
    subject: `Your SWIFT Transfer Instructions (Ref ${reference})`,
    text: `
Hello ${donorName || "Friend"},

Thank you for choosing to support Humble Vessel Foundation & Clinic.

Attached is a one–page PDF with everything your bank needs to send your donation.

Key points:
• You can send from your local currency (USD, EUR, GBP, etc.).
• Our bank receives funds in ${receiveCurrency} and converts automatically.
• Ask your bank to include this reference exactly:

    ${reference}

A bank on the receiving side may deduct a fixed fee of about USD ${feeUsd}.

If you need any help while making the transfer, simply reply to this email or WhatsApp us.

With gratitude,
Humble Vessel Foundation & Clinic
`.trim(),
  };
}
