import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getDatabaseUrl } from "./env";

type GlobalWithPrisma = typeof globalThis & {
  __erpPrisma?: PrismaClient;
  __erpPgPool?: Pool;
};

const globalForPrisma = globalThis as GlobalWithPrisma;

/**
 * Strips accidental outer quotes and upgrades sslmode=require/prefer/verify-ca
 * to sslmode=verify-full (matching pg v8 semantics without pg-connection-string
 * deprecation warnings unless uselibpqcompat=true is explicitly requested).
 */
export function normalizePostgresConnectionString(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/^["']+|["']+$/g, "");
  try {
    const parsed = new URL(trimmed);
    const sslmode = parsed.searchParams.get("sslmode");
    const libpqCompat = parsed.searchParams.get("uselibpqcompat") === "true";
    if (
      !libpqCompat &&
      sslmode &&
      (sslmode === "require" || sslmode === "prefer" || sslmode === "verify-ca")
    ) {
      parsed.searchParams.set("sslmode", "verify-full");
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export interface DatabaseConnectionIssue {
  title: string;
  description: string;
}

export function describeDatabaseConnectionError(
  error: unknown
): DatabaseConnectionIssue {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";

  if (message.includes("DATABASE_URL environment variable is not set")) {
    return {
      title: "Database Connection Required",
      description:
        "Configure DATABASE_URL for Neon PostgreSQL in .env (or Vercel Environment Variables) and redeploy before signing in.",
    };
  }

  if (
    code === "P2021" ||
    code === "42P01" ||
    /relation .* does not exist/i.test(message)
  ) {
    return {
      title: "Database Migration Required",
      description:
        "Connected to Neon PostgreSQL, but ERP tables are missing. Run npx prisma migrate deploy before signing in.",
    };
  }

  if (
    code === "EAI_AGAIN" ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT" ||
    code === "ECONNREFUSED" ||
    code === "P1001" ||
    /EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNREFUSED/i.test(message)
  ) {
    return {
      title: "Database Unreachable (Network / DNS Error)",
      description:
        "Unable to resolve or connect to Neon PostgreSQL from this server. Check internet/DNS connectivity (on WSL2, verify DNS resolves *.aws.neon.tech using 8.8.8.8 / 1.1.1.1) and refresh.",
    };
  }

  return {
    title: "Database Connection Error",
    description:
      "Unable to query Neon PostgreSQL right now. Verify DATABASE_URL in .env / Vercel Environment Variables and check server logs.",
  };
}

export function getDb(): PrismaClient {
  if (globalForPrisma.__erpPrisma) {
    return globalForPrisma.__erpPrisma;
  }

  const connectionString = normalizePostgresConnectionString(getDatabaseUrl());
  const pool =
    globalForPrisma.__erpPgPool ??
    new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 15_000,
    });

  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

  globalForPrisma.__erpPgPool = pool;
  globalForPrisma.__erpPrisma = client;

  return client;
}

export type DbClient = PrismaClient;
export type DbTransaction = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
