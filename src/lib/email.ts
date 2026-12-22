import nodemailer from "nodemailer";
import { getSmtpConfig, type SmtpConfig } from "./env";

export class EmailNotConfiguredError extends Error {
  constructor(
    message = "Email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and EMAIL_FROM in environment variables."
  ) {
    super(message);
    this.name = "EmailNotConfiguredError";
  }
}

export function isEmailDeliveryConfigured(): boolean {
  return getSmtpConfig() !== null;
}

export function createSmtpTransport(config: SmtpConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth:
      config.user && config.pass
        ? {
            user: config.user,
            pass: config.pass,
          }
        : undefined,
  });
}

export interface PasswordResetEmailParams {
  to: string;
  recipientName: string;
  resetUrl: string;
  expiresInMinutes: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendPasswordResetEmail(
  params: PasswordResetEmailParams,
  overrideConfig?: SmtpConfig
): Promise<{ messageId: string }> {
  const config = overrideConfig ?? getSmtpConfig();
  if (!config) {
    throw new EmailNotConfiguredError();
  }

  const transporter = createSmtpTransport(config);
  const safeName = escapeHtml(params.recipientName);
  const safeUrl = escapeHtml(params.resetUrl);

  const info = await transporter.sendMail({
    from: config.from,
    to: params.to,
    subject: "Reset your Excellent Car Seat Cover ERP password",
    text: [
      `Hello ${params.recipientName},`,
      "",
      "We received a request to reset your Excellent Car Seat Cover ERP password.",
      `Open the link below within ${params.expiresInMinutes} minutes to set a new password:`,
      params.resetUrl,
      "",
      "If you did not request this password reset, you can safely ignore this email.",
    ].join("\n"),
    html: `
      <div style="font-family: Arial, sans-serif; color: #241710; background-color: #faf6f0; padding: 24px;">
        <div style="max-width: 520px; margin: 0 auto; background-color: #fffdf9; border: 1px solid #e3d6c6; border-radius: 8px; padding: 24px;">
          <h2 style="margin: 0 0 12px 0; color: #6b4226; font-size: 20px;">Excellent Car Seat Cover ERP</h2>
          <p style="margin: 0 0 12px 0; line-height: 1.5;">Hello ${safeName},</p>
          <p style="margin: 0 0 20px 0; line-height: 1.5;">
            We received a request to reset your ERP password. Click the button below within
            ${params.expiresInMinutes} minutes to choose a new password.
          </p>
          <p style="margin: 0 0 20px 0;">
            <a href="${safeUrl}" style="display: inline-block; background-color: #6b4226; color: #faf6f0; text-decoration: none; padding: 10px 18px; border-radius: 6px; font-weight: 600;">
              Reset Password
            </a>
          </p>
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #6e5a4b;">
            If the button does not open, copy and paste this URL into your browser:
          </p>
          <p style="margin: 0 0 16px 0; font-size: 12px; word-break: break-all; color: #6b4226;">
            ${safeUrl}
          </p>
          <p style="margin: 0; font-size: 12px; color: #6e5a4b;">
            If you did not request a password reset, you can safely ignore this email.
          </p>
        </div>
      </div>
    `,
  });

  return { messageId: info.messageId };
}
