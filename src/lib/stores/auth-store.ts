import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { generateOpaqueToken, hashToken } from "../crypto";
import { getDb } from "../db";
import {
  getAuthSecret,
  getDataStorageMode,
  isSelfRegistrationAllowed,
} from "../env";
import {
  EmailAlreadyExistsError,
  InvalidResetTokenError,
  RegistrationClosedError,
} from "../errors/auth-errors";
import { SESSION_TTL_DAYS, signSessionToken } from "../session-cookie";
import {
  mutateJsonStore,
  readJsonStore,
  type JsonUserRecord,
} from "./json-store";

export interface StoredUserSummary {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: Date;
}

export interface StoredUserAuth extends StoredUserSummary {
  passwordHash: string;
}

export interface StoredSessionResult {
  sessionId: string;
  signedCookie: string;
  expiresAt: Date;
}

export interface StoredSessionLookup {
  sessionId: string;
  expiresAt: Date;
  user: StoredUserSummary;
}

export interface AuditInput {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export interface StoredAuditLogEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: unknown;
  ipAddress: string | null;
  createdAt: Date;
  user: {
    name: string;
    email: string;
  } | null;
}

export interface ClientMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuthStore {
  countUsers(options?: { activeOnly?: boolean }): Promise<number>;
  listUsers(): Promise<StoredUserSummary[]>;
  findUserByEmail(email: string): Promise<StoredUserAuth | null>;
  findUserById(id: string): Promise<StoredUserAuth | null>;
  registerUserAndOptionalSession(params: {
    name: string;
    email: string;
    passwordHash: string;
    metadata: ClientMeta;
    createSessionAfterRegister?: boolean;
    createdByUserId?: string;
    auditAction?: string;
    skipRegistrationGate?: boolean;
  }): Promise<{ user: StoredUserSummary; session: StoredSessionResult | null }>;
  createSessionAndAudit(params: {
    userId: string;
    email: string;
    metadata: ClientMeta;
  }): Promise<StoredSessionResult>;
  findSessionWithUserByTokenHash(
    tokenHash: string
  ): Promise<StoredSessionLookup | null>;
  deleteSessionById(id: string): Promise<void>;
  deleteSessionByTokenHash(tokenHash: string): Promise<string | null>;
  countActiveSessions(now: Date): Promise<number>;
  createPasswordResetToken(params: {
    userId: string;
    email: string;
    tokenHash: string;
    expiresAt: Date;
    metadata: ClientMeta;
  }): Promise<void>;
  consumeResetTokenAndUpdatePassword(params: {
    tokenHash: string;
    newPasswordHash: string;
    metadata: ClientMeta;
  }): Promise<{ email: string }>;
  updatePasswordAndRevokeOtherSessions(params: {
    userId: string;
    currentSessionId: string;
    newPasswordHash: string;
    metadata: ClientMeta;
  }): Promise<void>;
  recordAudit(input: AuditInput): Promise<void>;
  countAuditLogs(): Promise<number>;
  listRecentAuditLogs(limit: number): Promise<StoredAuditLogEntry[]>;
  checkHealth(): Promise<{ mode: "prisma" | "json" }>;
}

function getSessionExpiryDate(): Date {
  return new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

const prismaAuthStore: AuthStore = {
  async countUsers(options) {
    const db = getDb();
    return db.user.count({
      where: options?.activeOnly ? { isActive: true } : undefined,
    });
  },

  async listUsers() {
    const db = getDb();
    return db.user.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        createdAt: true,
      },
    });
  },

  async findUserByEmail(email) {
    const db = getDb();
    return db.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        isActive: true,
        createdAt: true,
      },
    });
  },

  async findUserById(id) {
    const db = getDb();
    return db.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        isActive: true,
        createdAt: true,
      },
    });
  },

  async registerUserAndOptionalSession(params) {
    const db = getDb();
    const rawToken = params.createSessionAfterRegister
      ? generateOpaqueToken(32)
      : null;
    const tokenHash = rawToken ? hashToken(rawToken) : null;
    const expiresAt = getSessionExpiryDate();
    const signedCookie = rawToken
      ? await signSessionToken(rawToken, getAuthSecret())
      : null;

    return db.$transaction(async (tx) => {
      if (
        !params.skipRegistrationGate &&
        !params.createdByUserId &&
        !isSelfRegistrationAllowed()
      ) {
        const existingCount = await tx.user.count();
        if (existingCount > 0) {
          throw new RegistrationClosedError();
        }
      }

      const existing = await tx.user.findUnique({
        where: { email: params.email },
        select: { id: true },
      });
      if (existing) {
        throw new EmailAlreadyExistsError();
      }

      const user = await tx.user.create({
        data: {
          name: params.name,
          email: params.email,
          passwordHash: params.passwordHash,
        },
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.createdByUserId ?? user.id,
          action:
            params.auditAction ??
            (params.createdByUserId ? "AUTH_USER_CREATED" : "AUTH_REGISTER"),
          entityType: "User",
          entityId: user.id,
          details: { email: user.email } as Prisma.InputJsonValue,
          ipAddress: params.metadata.ipAddress,
        },
      });

      let sessionResult: StoredSessionResult | null = null;
      if (tokenHash && signedCookie) {
        const session = await tx.session.create({
          data: {
            tokenHash,
            userId: user.id,
            expiresAt,
            ipAddress: params.metadata.ipAddress,
            userAgent: params.metadata.userAgent,
          },
          select: { id: true, expiresAt: true },
        });
        sessionResult = {
          sessionId: session.id,
          signedCookie,
          expiresAt: session.expiresAt,
        };
      }

      return { user, session: sessionResult };
    });
  },

  async createSessionAndAudit(params) {
    const db = getDb();
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = getSessionExpiryDate();
    const signedCookie = await signSessionToken(rawToken, getAuthSecret());

    return db.$transaction(async (tx) => {
      const session = await tx.session.create({
        data: {
          tokenHash,
          userId: params.userId,
          expiresAt,
          ipAddress: params.metadata.ipAddress,
          userAgent: params.metadata.userAgent,
        },
        select: { id: true, expiresAt: true },
      });

      await tx.auditLog.create({
        data: {
          userId: params.userId,
          action: "AUTH_LOGIN",
          entityType: "Session",
          entityId: session.id,
          details: { email: params.email } as Prisma.InputJsonValue,
          ipAddress: params.metadata.ipAddress,
        },
      });

      return {
        sessionId: session.id,
        signedCookie,
        expiresAt: session.expiresAt,
      };
    });
  },

  async findSessionWithUserByTokenHash(tokenHash) {
    const db = getDb();
    const session = await db.session.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            isActive: true,
            createdAt: true,
          },
        },
      },
    });
    if (!session) return null;
    return {
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: session.user,
    };
  },

  async deleteSessionById(id) {
    const db = getDb();
    await db.session.delete({ where: { id } }).catch(() => undefined);
  },

  async deleteSessionByTokenHash(tokenHash) {
    const db = getDb();
    const existing = await db.session.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true },
    });
    if (!existing) return null;
    await db.session.delete({ where: { id: existing.id } });
    return existing.userId;
  },

  async countActiveSessions(now) {
    const db = getDb();
    return db.session.count({ where: { expiresAt: { gt: now } } });
  },

  async createPasswordResetToken(params) {
    const db = getDb();
    await db.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: params.userId, usedAt: null },
        data: { usedAt: new Date() },
      });

      const resetRecord = await tx.passwordResetToken.create({
        data: {
          tokenHash: params.tokenHash,
          userId: params.userId,
          expiresAt: params.expiresAt,
        },
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          userId: params.userId,
          action: "AUTH_PASSWORD_RESET_REQUESTED",
          entityType: "PasswordResetToken",
          entityId: resetRecord.id,
          details: { email: params.email } as Prisma.InputJsonValue,
          ipAddress: params.metadata.ipAddress,
        },
      });
    });
  },

  async consumeResetTokenAndUpdatePassword(params) {
    const db = getDb();
    const now = new Date();
    return db.$transaction(async (tx) => {
      const tokenRecord = await tx.passwordResetToken.findUnique({
        where: { tokenHash: params.tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
          user: { select: { id: true, email: true, isActive: true } },
        },
      });

      if (
        !tokenRecord ||
        tokenRecord.usedAt !== null ||
        tokenRecord.expiresAt <= now ||
        !tokenRecord.user.isActive
      ) {
        throw new InvalidResetTokenError();
      }

      const updatedToken = await tx.passwordResetToken.updateMany({
        where: { id: tokenRecord.id, usedAt: null },
        data: { usedAt: now },
      });
      if (updatedToken.count !== 1) {
        throw new InvalidResetTokenError();
      }

      await tx.user.update({
        where: { id: tokenRecord.userId },
        data: { passwordHash: params.newPasswordHash },
      });

      const revoked = await tx.session.deleteMany({
        where: { userId: tokenRecord.userId },
      });

      await tx.auditLog.create({
        data: {
          userId: tokenRecord.userId,
          action: "AUTH_PASSWORD_RESET_COMPLETED",
          entityType: "User",
          entityId: tokenRecord.userId,
          details: { revokedSessions: revoked.count } as Prisma.InputJsonValue,
          ipAddress: params.metadata.ipAddress,
        },
      });

      return { email: tokenRecord.user.email };
    });
  },

  async updatePasswordAndRevokeOtherSessions(params) {
    const db = getDb();
    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: params.userId },
        data: { passwordHash: params.newPasswordHash },
      });

      const revokedOthers = await tx.session.deleteMany({
        where: {
          userId: params.userId,
          id: { not: params.currentSessionId },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: params.userId,
          action: "AUTH_PASSWORD_CHANGED",
          entityType: "User",
          entityId: params.userId,
          details: {
            revokedOtherSessions: revokedOthers.count,
          } as Prisma.InputJsonValue,
          ipAddress: params.metadata.ipAddress,
        },
      });
    });
  },

  async recordAudit(input) {
    const db = getDb();
    await db.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        details: input.details as Prisma.InputJsonValue | undefined,
        ipAddress: input.ipAddress ?? null,
      },
    });
  },

  async countAuditLogs() {
    const db = getDb();
    return db.auditLog.count();
  },

  async listRecentAuditLogs(limit) {
    const db = getDb();
    return db.auditLog.findMany({
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { name: true, email: true } },
      },
    });
  },

  async checkHealth() {
    const db = getDb();
    await db.$queryRaw`SELECT 1`;
    return { mode: "prisma" };
  },
};

function toUserSummary(user: JsonUserRecord): StoredUserSummary {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    createdAt: new Date(user.createdAt),
  };
}

function toUserAuth(user: JsonUserRecord): StoredUserAuth {
  return {
    ...toUserSummary(user),
    passwordHash: user.passwordHash,
  };
}

const jsonAuthStore: AuthStore = {
  async countUsers(options) {
    const data = await readJsonStore();
    if (options?.activeOnly) {
      return data.users.filter((u) => u.isActive).length;
    }
    return data.users.length;
  },

  async listUsers() {
    const data = await readJsonStore();
    return [...data.users]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toUserSummary);
  },

  async findUserByEmail(email) {
    const data = await readJsonStore();
    const user = data.users.find((u) => u.email === email);
    return user ? toUserAuth(user) : null;
  },

  async findUserById(id) {
    const data = await readJsonStore();
    const user = data.users.find((u) => u.id === id);
    return user ? toUserAuth(user) : null;
  },

  async registerUserAndOptionalSession(params) {
    const rawToken = params.createSessionAfterRegister
      ? generateOpaqueToken(32)
      : null;
    const tokenHash = rawToken ? hashToken(rawToken) : null;
    const expiresAt = getSessionExpiryDate();
    const signedCookie = rawToken
      ? await signSessionToken(rawToken, getAuthSecret())
      : null;

    return mutateJsonStore((data) => {
      if (
        !params.skipRegistrationGate &&
        !params.createdByUserId &&
        !isSelfRegistrationAllowed()
      ) {
        if (data.users.length > 0) {
          throw new RegistrationClosedError();
        }
      }

      if (data.users.some((u) => u.email === params.email)) {
        throw new EmailAlreadyExistsError();
      }

      const nowIso = new Date().toISOString();
      const newUser: JsonUserRecord = {
        id: randomUUID(),
        name: params.name,
        email: params.email,
        passwordHash: params.passwordHash,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      data.users.push(newUser);

      data.auditLogs.push({
        id: randomUUID(),
        userId: params.createdByUserId ?? newUser.id,
        action:
          params.auditAction ??
          (params.createdByUserId ? "AUTH_USER_CREATED" : "AUTH_REGISTER"),
        entityType: "User",
        entityId: newUser.id,
        details: { email: newUser.email },
        ipAddress: params.metadata.ipAddress,
        createdAt: nowIso,
      });

      let sessionResult: StoredSessionResult | null = null;
      if (tokenHash && signedCookie) {
        const sessionId = randomUUID();
        data.sessions.push({
          id: sessionId,
          tokenHash,
          userId: newUser.id,
          expiresAt: expiresAt.toISOString(),
          ipAddress: params.metadata.ipAddress,
          userAgent: params.metadata.userAgent,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        sessionResult = {
          sessionId,
          signedCookie,
          expiresAt,
        };
      }

      return { user: toUserSummary(newUser), session: sessionResult };
    });
  },

  async createSessionAndAudit(params) {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = getSessionExpiryDate();
    const signedCookie = await signSessionToken(rawToken, getAuthSecret());

    return mutateJsonStore((data) => {
      const nowIso = new Date().toISOString();
      const sessionId = randomUUID();

      data.sessions.push({
        id: sessionId,
        tokenHash,
        userId: params.userId,
        expiresAt: expiresAt.toISOString(),
        ipAddress: params.metadata.ipAddress,
        userAgent: params.metadata.userAgent,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      data.auditLogs.push({
        id: randomUUID(),
        userId: params.userId,
        action: "AUTH_LOGIN",
        entityType: "Session",
        entityId: sessionId,
        details: { email: params.email },
        ipAddress: params.metadata.ipAddress,
        createdAt: nowIso,
      });

      return { sessionId, signedCookie, expiresAt };
    });
  },

  async findSessionWithUserByTokenHash(tokenHash) {
    const data = await readJsonStore();
    const session = data.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    const user = data.users.find((u) => u.id === session.userId);
    if (!user) return null;
    return {
      sessionId: session.id,
      expiresAt: new Date(session.expiresAt),
      user: toUserSummary(user),
    };
  },

  async deleteSessionById(id) {
    return mutateJsonStore((data) => {
      data.sessions = data.sessions.filter((s) => s.id !== id);
    });
  },

  async deleteSessionByTokenHash(tokenHash) {
    return mutateJsonStore((data) => {
      const target = data.sessions.find((s) => s.tokenHash === tokenHash);
      if (!target) return null;
      data.sessions = data.sessions.filter((s) => s.id !== target.id);
      return target.userId;
    });
  },

  async countActiveSessions(now) {
    const data = await readJsonStore();
    return data.sessions.filter((s) => new Date(s.expiresAt) > now).length;
  },

  async createPasswordResetToken(params) {
    return mutateJsonStore((data) => {
      const nowIso = new Date().toISOString();

      data.passwordResetTokens = data.passwordResetTokens.map((token) =>
        token.userId === params.userId && token.usedAt === null
          ? { ...token, usedAt: nowIso }
          : token
      );

      const resetTokenId = randomUUID();
      data.passwordResetTokens.push({
        id: resetTokenId,
        tokenHash: params.tokenHash,
        userId: params.userId,
        expiresAt: params.expiresAt.toISOString(),
        usedAt: null,
        createdAt: nowIso,
      });

      data.auditLogs.push({
        id: randomUUID(),
        userId: params.userId,
        action: "AUTH_PASSWORD_RESET_REQUESTED",
        entityType: "PasswordResetToken",
        entityId: resetTokenId,
        details: { email: params.email },
        ipAddress: params.metadata.ipAddress,
        createdAt: nowIso,
      });
    });
  },

  async consumeResetTokenAndUpdatePassword(params) {
    return mutateJsonStore((data) => {
      const now = new Date();
      const nowIso = now.toISOString();

      const tokenRecord = data.passwordResetTokens.find(
        (t) => t.tokenHash === params.tokenHash
      );
      const user = tokenRecord
        ? data.users.find((u) => u.id === tokenRecord.userId)
        : undefined;

      if (
        !tokenRecord ||
        tokenRecord.usedAt !== null ||
        new Date(tokenRecord.expiresAt) <= now ||
        !user ||
        !user.isActive
      ) {
        throw new InvalidResetTokenError();
      }

      tokenRecord.usedAt = nowIso;
      user.passwordHash = params.newPasswordHash;
      user.updatedAt = nowIso;

      const beforeCount = data.sessions.length;
      data.sessions = data.sessions.filter((s) => s.userId !== user.id);
      const revokedSessions = beforeCount - data.sessions.length;

      data.auditLogs.push({
        id: randomUUID(),
        userId: user.id,
        action: "AUTH_PASSWORD_RESET_COMPLETED",
        entityType: "User",
        entityId: user.id,
        details: { revokedSessions },
        ipAddress: params.metadata.ipAddress,
        createdAt: nowIso,
      });

      return { email: user.email };
    });
  },

  async updatePasswordAndRevokeOtherSessions(params) {
    return mutateJsonStore((data) => {
      const nowIso = new Date().toISOString();
      const user = data.users.find((u) => u.id === params.userId);
      if (!user) return;

      user.passwordHash = params.newPasswordHash;
      user.updatedAt = nowIso;

      const beforeCount = data.sessions.length;
      data.sessions = data.sessions.filter(
        (s) => s.userId !== params.userId || s.id === params.currentSessionId
      );
      const revokedOtherSessions = beforeCount - data.sessions.length;

      data.auditLogs.push({
        id: randomUUID(),
        userId: params.userId,
        action: "AUTH_PASSWORD_CHANGED",
        entityType: "User",
        entityId: params.userId,
        details: { revokedOtherSessions },
        ipAddress: params.metadata.ipAddress,
        createdAt: nowIso,
      });
    });
  },

  async recordAudit(input) {
    return mutateJsonStore((data) => {
      data.auditLogs.push({
        id: randomUUID(),
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        details: input.details ?? null,
        ipAddress: input.ipAddress ?? null,
        createdAt: new Date().toISOString(),
      });
    });
  },

  async countAuditLogs() {
    const data = await readJsonStore();
    return data.auditLogs.length;
  },

  async listRecentAuditLogs(limit) {
    const data = await readJsonStore();
    const usersById = new Map(data.users.map((u) => [u.id, u]));
    return [...data.auditLogs]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((log) => {
        const user = log.userId ? usersById.get(log.userId) : undefined;
        return {
          id: log.id,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          details: log.details,
          ipAddress: log.ipAddress,
          createdAt: new Date(log.createdAt),
          user: user ? { name: user.name, email: user.email } : null,
        };
      });
  },

  async checkHealth() {
    await readJsonStore();
    return { mode: "json" };
  },
};

export function getAuthStore(): AuthStore {
  return getDataStorageMode() === "json" ? jsonAuthStore : prismaAuthStore;
}
