import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getDatabaseUrl } from "./env";

type GlobalWithPrisma = typeof globalThis & {
  __erpPrisma?: PrismaClient;
  __erpPgPool?: Pool;
};

const globalForPrisma = globalThis as GlobalWithPrisma;

export function getDb(): PrismaClient {
  if (globalForPrisma.__erpPrisma) {
    return globalForPrisma.__erpPrisma;
  }

  const connectionString = getDatabaseUrl();
  const pool =
    globalForPrisma.__erpPgPool ??
    new Pool({
      connectionString,
      max: 10,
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
