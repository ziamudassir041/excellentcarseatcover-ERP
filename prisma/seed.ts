import "dotenv/config";
import { getDb } from "../src/lib/db";
import { hashPassword } from "../src/lib/crypto";
import { getDataStorageMode } from "../src/lib/env";
import { getAuthStore } from "../src/lib/stores/auth-store";

async function main() {
  const mode = getDataStorageMode();
  let disconnectNeeded = false;

  try {
    const name = process.env.SEED_USER_NAME?.trim();
    const email = process.env.SEED_USER_EMAIL?.trim().toLowerCase();
    const password = process.env.SEED_USER_PASSWORD;

    if (!name || !email || !password) {
      throw new Error(
        "Set SEED_USER_NAME, SEED_USER_EMAIL, and SEED_USER_PASSWORD environment variables before running prisma/seed.ts."
      );
    }

    if (
      password.length < 8 ||
      !/[A-Za-z]/.test(password) ||
      !/\d/.test(password)
    ) {
      throw new Error(
        "SEED_USER_PASSWORD must be at least 8 characters long and include at least one letter and one number."
      );
    }

    const store = getAuthStore();
    if (mode === "prisma") {
      disconnectNeeded = true;
    }

    const existing = await store.findUserByEmail(email);
    if (existing) {
      console.log(`Seed user already exists for ${email}`);
      return;
    }

    const passwordHash = await hashPassword(password);
    const { user } = await store.registerUserAndOptionalSession({
      name,
      email,
      passwordHash,
      metadata: { ipAddress: null, userAgent: "prisma-seed" },
      createSessionAfterRegister: false,
      skipRegistrationGate: true,
      auditAction: "AUTH_USER_SEEDED",
    });

    console.log(`Created seed user (${mode} store): ${user.name} <${user.email}>`);
  } finally {
    if (disconnectNeeded) {
      await getDb().$disconnect();
    }
  }
}

main().catch((error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
