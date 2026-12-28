import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { merchantCode, swiftConfig } from "./config";
import type { Donation } from "./donations";

// The standard PDF fonts only cover Western European characters.
const printable = (text: string) => text.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

/** `donorName` is only passed for the copy emailed to the donor, never for public downloads. */
export function donationPdf(donation: Donation, donorName = ""): Promise<Buffer> {
  return donation.method === "swift" ? swiftPdf(donation, donorName) : airtelPdf(donation);
}

export const pdfFilename = (donation: Donation) =>
  `HumbleVessel_${donation.method === "swift" ? "SWIFT" : "Airtel"}_${donation.reference}.pdf`;

async function airtelPdf({ amount, currency, reference }: Donation): Promise<Buffer> {
  const code = merchantCode();
  const website = process.env.ORG_WEBSITE || "https://humblevesselfoundationandclinic.org";
  const whatsapp = process.env.ORG_WHATSAPP || "+256 774 381 886";

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold    = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const brandBlue  = rgb(0 / 255, 90 / 255, 140 / 255);
  const brandGreen = rgb(0 / 255, 112 / 255, 60 / 255);
  const grayText   = rgb(0.2, 0.2, 0.2);

  // try to embed logo
  try {
    const logoPath = path.join(process.cwd(), "public", "images", "logo.png");
    const logoBytes = fs.readFileSync(logoPath);
    const logo = await pdfDoc.embedPng(logoBytes);
    const scale = 0.22;
    page.drawImage(logo, {
      x: 60,
      y: height - 95,
      width: logo.width * scale,
      height: logo.height * scale,
    });
  } catch {}

  let y = height - 120;

  const drawText = (text: string, opts: { bold?: boolean; size?: number; color?: any } = {}) => {
    const { bold = false, size = 12, color = rgb(0, 0, 0) } = opts;
    const lines = (text || "").split("\n");
    for (const line of lines) {
      page.drawText(line, { x: 60, y, size, font: bold ? fontBold : fontRegular, color });
      y -= size + 6;
    }
    y -= 2;
  };

  // Header
  drawText("Humble Vessel Foundation & Clinic", { bold: true, size: 18, color: brandBlue });
  drawText("Airtel Money — Merchant Payment Instructions", { size: 12, color: brandGreen });
  y -= 10;

  // Divider
  page.drawLine({ start: { x: 60, y }, end: { x: width - 60, y }, thickness: 1.2, color: brandBlue });
  y -= 24;

  // Summary
  drawText(`Merchant Code: ${code}`, { bold: true, size: 13 });
  drawText(`Amount: ${currency} ${Number(amount || 0).toLocaleString()}`);
  drawText(`Payment Reference (enter exactly): ${reference}`, { bold: true });
  y -= 8;

  // Divider
  page.drawLine({ start: { x: 60, y }, end: { x: width - 60, y }, thickness: 0.8, color: brandBlue });
  y -= 20;

  // Steps
  drawText("How to pay with Airtel Money:", { bold: true, size: 14, color: brandBlue });
  drawText("1) On your Airtel line, dial *185#");
  drawText("2) Choose Pay Bill / Merchant");
  drawText(`3) Enter Merchant Code: ${code}`);
  drawText(`4) Enter Amount: ${currency} ${Number(amount || 0).toLocaleString()}`);
  drawText(`5) Enter Payment Reference: ${reference}`);
  drawText("6) Confirm and complete the payment on your phone.");
  y -= 6;

  drawText("Tip: Keep your transaction SMS/receipt for your records.", { size: 10, color: grayText });
  y -= 16;

  // Footer
  const footerH = 40;
  const footerY = 30;
  page.drawLine({
    start: { x: 60, y: footerY + footerH },
    end:   { x: width - 60, y: footerY + footerH },
    thickness: 0.7,
    color: brandBlue,
  });

  const fs10 = 10;
  page.drawText(website, { x: 60, y: footerY + 12, size: fs10, font: fontRegular, color: grayText });
  const rightText = `WhatsApp: ${whatsapp}`;
  const tw = fontRegular.widthOfTextAtSize(rightText, fs10);
  page.drawText(rightText, { x: width - 60 - tw, y: footerY + 12, size: fs10, font: fontRegular, color: grayText });

  return Buffer.from(await pdfDoc.save());
}

async function swiftPdf({ amount, currency, reference }: Donation, donorName: string): Promise<Buffer> {
  const bank = swiftConfig();

  // Create PDF
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]); // A4 portrait
  const helv = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let y = 800;
  const marginX = 60;
  const lineHeight = 16;

  const drawHeading = (text: string) => {
    page.drawText(text, {
      x: marginX,
      y,
      size: 18,
      font: helvBold,
      color: rgb(0, 0.4, 0.7),
    });
    y -= 26;
  };

  const drawLabel = (label: string, value: string) => {
    page.drawText(label, {
      x: marginX,
      y,
      size: 11,
      font: helvBold,
      color: rgb(0.1, 0.1, 0.1),
    });
    page.drawText(value, {
      x: marginX + 140,
      y,
      size: 11,
      font: helv,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= lineHeight;
  };

  const drawParagraph = (text: string) => {
    const words = text.split(" ");
    let line = "";
    const maxWidth = 475;

    for (const w of words) {
      const trial = line ? line + " " + w : w;
      const width = helv.widthOfTextAtSize(trial, 11);
      if (width > maxWidth) {
        page.drawText(line, {
          x: marginX,
          y,
          size: 11,
          font: helv,
          color: rgb(0.1, 0.1, 0.1),
        });
        y -= lineHeight;
        line = w;
      } else {
        line = trial;
      }
    }
    if (line) {
      page.drawText(line, {
        x: marginX,
        y,
        size: 11,
        font: helv,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= lineHeight;
    }
    y -= 6;
  };

  // Header
  page.drawText("Humble Vessel Foundation & Clinic", {
    x: marginX,
    y,
    size: 20,
    font: helvBold,
    color: rgb(0, 0.4, 0.7),
  });
  y -= 28;
  page.drawText("SWIFT Transfer Instructions", {
    x: marginX,
    y,
    size: 13,
    font: helv,
    color: rgb(0.1, 0.1, 0.1),
  });
  y -= 30;

  // Donor + reference
  drawHeading("Your Details");
  if (donorName) drawLabel("Donor name:", printable(donorName));
  drawLabel("Amount:", `${currency} ${amount}`);
  drawLabel("Receiving currency:", bank.receiveCurrency);
  drawLabel("Payment reference:", reference);
  y -= 16;

  // Bank account section
  drawHeading("Account to Receive Your Donation");
  drawLabel("Beneficiary:", printable(bank.beneficiaryName));
  drawLabel("Address:", printable(bank.beneficiaryAddress));
  y -= 10;

  drawLabel("Bank:", printable(bank.bankName));
  drawLabel("Bank address:", printable(bank.bankAddress));
  drawLabel("SWIFT/BIC:", printable(bank.bic));
  drawLabel("Account number:", printable(bank.accountNumber));
  y -= 20;

  // What to tell your bank
  drawHeading("Instructions for Your Bank");
  drawParagraph(
    "1. You can send your donation from any major currency (for example USD, EUR, GBP, etc.). Your bank will send in your local currency and our account will receive the funds in " +
      bank.receiveCurrency +
      "."
  );
  drawParagraph(
    "2. Please give your bank the Payment Reference above and ask them to include it exactly in the SWIFT transfer details."
  );
  drawParagraph(
    `3. The receiving bank may deduct a fixed fee of about USD ${bank.feeUsd.toFixed(
      0
    )} before the funds reach the clinic.`
  );
  drawParagraph(
    "4. If the bank asks for an invoice or proof, you may show them this page as the official donation instructions."
  );

  y -= 10;
  page.drawText("Thank you for supporting Humble Vessel Foundation & Clinic.", {
    x: marginX,
    y,
    size: 11,
    font: helvBold,
    color: rgb(0, 0.4, 0.2),
  });

  return Buffer.from(await pdfDoc.save());
}
