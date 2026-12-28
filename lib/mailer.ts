import nodemailer from "nodemailer";
import { mailConfig } from "./config";

export type SendMailArgs = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
};

/** The sender always comes from server configuration, never from a request. */
export async function sendMail(message: SendMailArgs) {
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
  await transport.sendMail({
    ...message,
    from: { name: config.fromName, address: config.fromEmail },
  });
}
