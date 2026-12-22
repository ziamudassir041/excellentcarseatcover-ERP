import path from "node:path";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export type DataStorageMode = "prisma" | "json";

export function getDataStorageMode(): DataStorageMode {
  const explicit = process.env.DATA_STORAGE?.trim().toLowerCase();
  if (explicit === "json") {
    return "json";
  }
  return "prisma";
}

export function getDataJsonPath(): string {
  const configured = process.env.DATA_JSON_PATH?.trim() || "./data.json";
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
}

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL environment variable is not set. Configure your Neon PostgreSQL connection string in .env."
    );
  }
  return url;
}

export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "AUTH_SECRET environment variable must be set and at least 32 characters long."
    );
  }
  return secret;
}

export function getAppUrl(): string {
  const raw = process.env.APP_URL?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function isSelfRegistrationAllowed(): boolean {
  return process.env.ALLOW_SELF_REGISTRATION === "true";
}

export function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!host || !from) {
    return null;
  }

  const portRaw = process.env.SMTP_PORT?.trim() || "587";
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isFinite(port) || port <= 0) {
    return null;
  }

  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER?.trim() || undefined;
  const pass = process.env.SMTP_PASS?.trim() || undefined;

  if ((user && !pass) || (!user && pass)) {
    return null;
  }

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}
