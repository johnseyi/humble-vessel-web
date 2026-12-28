import nodemailer from "nodemailer";
import { mailConfig } from "./config";

export type SendMailArgs = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
};

/** The mail server may have accepted the message, but did not confirm it. */
export class DeliveryUnknownError extends Error {}

/**
 * The sender always comes from server configuration, never from a request.
 * `beforeSend` runs once the mail server has accepted our sign-in.
 */
export async function sendMail(message: SendMailArgs, beforeSend?: () => Promise<void>) {
  const config = mailConfig();
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  if (beforeSend) {
    await transport.verify();
    await beforeSend();
  }
  try {
    await transport.sendMail({
      ...message,
      from: { name: config.fromName, address: config.fromEmail },
    });
  } catch (error: any) {
    // A reply code is a clear refusal. A lost connection is not.
    if (error?.responseCode >= 400 || error?.code === "EENVELOPE") throw error;
    throw new DeliveryUnknownError();
  }
}
