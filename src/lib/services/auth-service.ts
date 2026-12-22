import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../crypto";
import { getAppUrl, isSelfRegistrationAllowed } from "../env";
import { recordAuditLog } from "../audit";
import type { ClientRequestMetadata } from "../auth";
import {
  EmailNotConfiguredError,
  isEmailDeliveryConfigured,
  sendPasswordResetEmail,
} from "../email";
import {
  EmailAlreadyExistsError,
  InvalidCurrentPasswordError,
  InvalidResetTokenError,
  RegistrationClosedError,
} from "../errors/auth-errors";
import { getAuthStore } from "../stores/auth-store";

export {
  EmailAlreadyExistsError,
  InvalidCurrentPasswordError,
  InvalidResetTokenError,
  RegistrationClosedError,
};

const PASSWORD_RESET_TTL_MINUTES = 30;
const DUMMY_SCRYPT_HASH =
  "scrypt$000102030405060708090a0b0c0d0e0f$000102030405060708090a0b0c0d0e0f000102030405060708090a0b0c0d0e0f000102030405060708090a0b0c0d0e0f000102030405060708090a0b0c0d0e0f";

export async function canSelfRegister(): Promise<boolean> {
  if (isSelfRegistrationAllowed()) {
    return true;
  }
  const userCount = await getAuthStore().countUsers();
  return userCount === 0;
}

export async function registerUserAccount(params: {
  name: string;
  email: string;
  password: string;
  metadata: ClientRequestMetadata;
  createSessionAfterRegister?: boolean;
  createdByUserId?: string;
}) {
  const normalizedEmail = params.email.trim().toLowerCase();
  const passwordHash = await hashPassword(params.password);

  return getAuthStore().registerUserAndOptionalSession({
    name: params.name.trim(),
    email: normalizedEmail,
    passwordHash,
    metadata: params.metadata,
    createSessionAfterRegister: params.createSessionAfterRegister,
    createdByUserId: params.createdByUserId,
  });
}

export async function authenticateWithPassword(params: {
  email: string;
  password: string;
  metadata: ClientRequestMetadata;
}) {
  const store = getAuthStore();
  const normalizedEmail = params.email.trim().toLowerCase();
  const user = await store.findUserByEmail(normalizedEmail);

  const passwordValid = await verifyPassword(
    params.password,
    user ? user.passwordHash : DUMMY_SCRYPT_HASH
  );

  if (!user || !passwordValid || !user.isActive) {
    await recordAuditLog({
      userId: user?.id ?? null,
      action: "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user?.id ?? null,
      details: {
        email: normalizedEmail,
        reason: !user
          ? "account_not_found"
          : !user.isActive
            ? "account_inactive"
            : "invalid_password",
      },
      ipAddress: params.metadata.ipAddress,
    });
    return {
      ok: false as const,
      error: "Invalid email or password",
    };
  }

  const session = await store.createSessionAndAudit({
    userId: user.id,
    email: user.email,
    metadata: params.metadata,
  });

  return {
    ok: true as const,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      isActive: user.isActive,
      createdAt: user.createdAt,
    },
    session,
  };
}

export async function initiatePasswordReset(params: {
  email: string;
  metadata: ClientRequestMetadata;
}): Promise<{ delivered: boolean }> {
  if (!isEmailDeliveryConfigured()) {
    throw new EmailNotConfiguredError();
  }

  const store = getAuthStore();
  const normalizedEmail = params.email.trim().toLowerCase();
  const user = await store.findUserByEmail(normalizedEmail);

  if (!user || !user.isActive) {
    return { delivered: false };
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(
    Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000
  );

  await store.createPasswordResetToken({
    userId: user.id,
    email: user.email,
    tokenHash,
    expiresAt,
    metadata: params.metadata,
  });

  const resetUrl = `${getAppUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;

  await sendPasswordResetEmail({
    to: user.email,
    recipientName: user.name,
    resetUrl,
    expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
  });

  return { delivered: true };
}

export async function completePasswordReset(params: {
  token: string;
  newPassword: string;
  metadata: ClientRequestMetadata;
}): Promise<{ email: string }> {
  const tokenHash = hashToken(params.token);
  const newPasswordHash = await hashPassword(params.newPassword);

  return getAuthStore().consumeResetTokenAndUpdatePassword({
    tokenHash,
    newPasswordHash,
    metadata: params.metadata,
  });
}

export async function changeAuthenticatedPassword(params: {
  userId: string;
  currentSessionId: string;
  currentPassword: string;
  newPassword: string;
  metadata: ClientRequestMetadata;
}): Promise<void> {
  const store = getAuthStore();
  const user = await store.findUserById(params.userId);

  if (!user || !user.isActive) {
    throw new InvalidCurrentPasswordError();
  }

  const valid = await verifyPassword(params.currentPassword, user.passwordHash);
  if (!valid) {
    throw new InvalidCurrentPasswordError();
  }

  const newPasswordHash = await hashPassword(params.newPassword);

  await store.updatePasswordAndRevokeOtherSessions({
    userId: user.id,
    currentSessionId: params.currentSessionId,
    newPasswordHash,
    metadata: params.metadata,
  });
}
