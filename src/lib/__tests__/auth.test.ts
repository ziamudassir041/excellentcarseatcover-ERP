import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../crypto";
import {
  signSessionToken,
  verifySignedSessionCookie,
} from "../session-cookie";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from "../validators/auth";
import {
  EmailNotConfiguredError,
  isEmailDeliveryConfigured,
  sendPasswordResetEmail,
} from "../email";
import {
  InvalidResetTokenError,
  RegistrationClosedError,
  authenticateWithPassword,
  canSelfRegister,
  changeAuthenticatedPassword,
  completePasswordReset,
  registerUserAccount,
} from "../services/auth-service";
import { getAuthStore } from "../stores/auth-store";

test("hashPassword and verifyPassword produce salted scrypt hashes and reject mismatches", async () => {
  const hashA = await hashPassword("WorkshopPass2026");
  const hashB = await hashPassword("WorkshopPass2026");

  assert.notEqual(hashA, hashB, "identical passwords must use unique salts");
  assert.ok(hashA.startsWith("scrypt$"));
  assert.equal(await verifyPassword("WorkshopPass2026", hashA), true);
  assert.equal(await verifyPassword("WrongPassword123", hashA), false);
  assert.equal(await verifyPassword("WorkshopPass2026", "invalid-format"), false);
});

test("generateOpaqueToken and hashToken produce non-reversible SHA-256 digests", () => {
  const token1 = generateOpaqueToken(32);
  const token2 = generateOpaqueToken(32);

  assert.notEqual(token1, token2);
  assert.ok(token1.length >= 40);

  const digest = hashToken(token1);
  assert.equal(digest.length, 64);
  assert.equal(digest, hashToken(token1));
  assert.notEqual(digest, token1);
});

test("signSessionToken and verifySignedSessionCookie reject tampering", async () => {
  const secret = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const wrongSecret = "fedcba9876543210fedcba9876543210fedcba9876543210";
  const rawToken = generateOpaqueToken(32);

  const signed = await signSessionToken(rawToken, secret);
  assert.equal(await verifySignedSessionCookie(signed, secret), rawToken);
  assert.equal(await verifySignedSessionCookie(signed, wrongSecret), null);

  const replacementChar = signed[0] === "x" ? "y" : "x";
  const tamperedPayload = `${replacementChar}${signed.slice(1)}`;
  assert.equal(await verifySignedSessionCookie(tamperedPayload, secret), null);

  const sigCharIdx = signed.indexOf(".") + 2;
  const tamperedChar = signed[sigCharIdx] === "A" ? "Q" : "A";
  const tamperedSig = `${signed.slice(0, sigCharIdx)}${tamperedChar}${signed.slice(sigCharIdx + 1)}`;
  assert.equal(await verifySignedSessionCookie(tamperedSig, secret), null);
  assert.equal(await verifySignedSessionCookie("malformed", secret), null);
});

test("auth Zod schemas normalize email and enforce password policy", () => {
  const parsedLogin = loginSchema.parse({
    email: "  Owner@Company.COM ",
    password: "Password1",
  });
  assert.equal(parsedLogin.email, "owner@company.com");

  const weakRegister = registerSchema.safeParse({
    name: "Owner",
    email: "owner@company.com",
    password: "onlyletters",
    confirmPassword: "onlyletters",
  });
  assert.equal(weakRegister.success, false);

  const mismatchReset = resetPasswordSchema.safeParse({
    token: "valid-token-value-123456",
    password: "Password123",
    confirmPassword: "Password124",
  });
  assert.equal(mismatchReset.success, false);

  assert.equal(
    forgotPasswordSchema.safeParse({ email: "invalid-email" }).success,
    false
  );

  assert.equal(
    changePasswordSchema.safeParse({
      currentPassword: "OldPassword1",
      newPassword: "NewPassword2",
      confirmPassword: "NewPassword2",
    }).success,
    true
  );
});

test("sendPasswordResetEmail refuses fake delivery when SMTP is unconfigured", async () => {
  const prevHost = process.env.SMTP_HOST;
  const prevFrom = process.env.EMAIL_FROM;
  delete process.env.SMTP_HOST;
  delete process.env.EMAIL_FROM;

  try {
    assert.equal(isEmailDeliveryConfigured(), false);
    await assert.rejects(
      () =>
        sendPasswordResetEmail({
          to: "owner@example.com",
          recipientName: "Owner",
          resetUrl: "http://localhost:3000/reset-password?token=abc",
          expiresInMinutes: 30,
        }),
      (err: unknown) => err instanceof EmailNotConfiguredError
    );
  } finally {
    if (prevHost !== undefined) process.env.SMTP_HOST = prevHost;
    if (prevFrom !== undefined) process.env.EMAIL_FROM = prevFrom;
  }
});

test("sendPasswordResetEmail delivers reset URL over real SMTP protocol", async () => {
  let receivedPayload = "";
  const server = net.createServer((socket) => {
    let inData = false;
    socket.write("220 localhost ESMTP test\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (buffer.includes("\r\n")) {
        const idx = buffer.indexOf("\r\n");
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);

        if (inData) {
          if (line === ".") {
            inData = false;
            socket.write("250 2.0.0 Ok: queued\r\n");
          } else {
            receivedPayload += `${line}\r\n`;
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
          socket.write("250-localhost\r\n250 OK\r\n");
        } else if (upper.startsWith("MAIL FROM") || upper.startsWith("RCPT TO")) {
          socket.write("250 OK\r\n");
        } else if (upper === "DATA") {
          inData = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (upper === "QUIT") {
          socket.write("221 Bye\r\n");
          socket.end();
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");

    const resetUrl =
      "http://localhost:3000/reset-password?token=test-reset-token-987654";
    const result = await sendPasswordResetEmail(
      {
        to: "owner@example.com",
        recipientName: "Zia",
        resetUrl,
        expiresInMinutes: 30,
      },
      {
        host: "127.0.0.1",
        port: address.port,
        secure: false,
        from: "ERP <no-reply@example.com>",
      }
    );

    assert.ok(result.messageId);
    assert.ok(receivedPayload.includes("test-reset-token-987654"));
    assert.ok(receivedPayload.includes("owner@example.com"));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("json auth store supports registration, login, password change, reset token revocation, and audit logs", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "erp-json-auth-"));
  const testDataPath = path.join(tempDir, "data.json");

  const prevStorage = process.env.DATA_STORAGE;
  const prevPath = process.env.DATA_JSON_PATH;
  const prevSecret = process.env.AUTH_SECRET;
  const prevSignup = process.env.ALLOW_SELF_REGISTRATION;

  process.env.DATA_STORAGE = "json";
  process.env.DATA_JSON_PATH = testDataPath;
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.ALLOW_SELF_REGISTRATION = "false";

  try {
    assert.equal(await canSelfRegister(), true);

    const registered = await registerUserAccount({
      name: "Test Owner",
      email: "owner@test.local",
      password: "Password123",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
      createSessionAfterRegister: true,
    });
    assert.equal(registered.user.email, "owner@test.local");
    assert.ok(registered.session?.signedCookie);

    assert.equal(await canSelfRegister(), false);

    await assert.rejects(
      () =>
        registerUserAccount({
          name: "Unauthorized Second",
          email: "second@test.local",
          password: "Password123",
          metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
        }),
      (err: unknown) => err instanceof RegistrationClosedError
    );

    const badLogin = await authenticateWithPassword({
      email: "owner@test.local",
      password: "WrongPassword1",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });
    assert.equal(badLogin.ok, false);

    const goodLogin = await authenticateWithPassword({
      email: "owner@test.local",
      password: "Password123",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });
    assert.equal(goodLogin.ok, true);
    assert.ok(goodLogin.ok);

    await changeAuthenticatedPassword({
      userId: registered.user.id,
      currentSessionId: goodLogin.session.sessionId,
      currentPassword: "Password123",
      newPassword: "UpdatedPass456",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });

    const store = getAuthStore();
    assert.equal(await store.countActiveSessions(new Date()), 1);

    const rawReset = generateOpaqueToken(32);
    await store.createPasswordResetToken({
      userId: registered.user.id,
      email: registered.user.email,
      tokenHash: hashToken(rawReset),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });

    const resetResult = await completePasswordReset({
      token: rawReset,
      newPassword: "FinalPassword789",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });
    assert.equal(resetResult.email, "owner@test.local");
    assert.equal(await store.countActiveSessions(new Date()), 0);

    await assert.rejects(
      () =>
        completePasswordReset({
          token: rawReset,
          newPassword: "AnotherPassword789",
          metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
        }),
      (err: unknown) => err instanceof InvalidResetTokenError
    );

    const relogin = await authenticateWithPassword({
      email: "owner@test.local",
      password: "FinalPassword789",
      metadata: { ipAddress: "127.0.0.1", userAgent: "node-test" },
    });
    assert.equal(relogin.ok, true);
    assert.ok((await store.countAuditLogs()) >= 5);
  } finally {
    if (prevStorage === undefined) delete process.env.DATA_STORAGE;
    else process.env.DATA_STORAGE = prevStorage;
    if (prevPath === undefined) delete process.env.DATA_JSON_PATH;
    else process.env.DATA_JSON_PATH = prevPath;
    if (prevSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevSecret;
    if (prevSignup === undefined) delete process.env.ALLOW_SELF_REGISTRATION;
    else process.env.ALLOW_SELF_REGISTRATION = prevSignup;

    await rm(tempDir, { recursive: true, force: true });
  }
});
