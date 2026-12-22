import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { hashToken } from "./crypto";
import { getAuthSecret } from "./env";
import {
  SESSION_COOKIE_NAME,
  verifySignedSessionCookie,
} from "./session-cookie";
import { getAuthStore } from "./stores/auth-store";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: Date;
}

export interface AuthenticatedSession {
  sessionId: string;
  expiresAt: Date;
  user: AuthenticatedUser;
}

export interface ClientRequestMetadata {
  ipAddress: string | null;
  userAgent: string | null;
}

export async function getClientMetadata(): Promise<ClientRequestMetadata> {
  const headerList = await headers();
  const forwardedFor = headerList.get("x-forwarded-for");
  const realIp = headerList.get("x-real-ip");
  const ipAddress = forwardedFor
    ? forwardedFor.split(",")[0]?.trim() || null
    : realIp?.trim() || null;
  const userAgent = headerList.get("user-agent")?.slice(0, 300) || null;
  return { ipAddress, userAgent };
}

export async function setSessionCookie(
  signedValue: string,
  expiresAt: Date
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, signedValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentSession(): Promise<AuthenticatedSession | null> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawCookie) {
    return null;
  }

  let secret: string;
  try {
    secret = getAuthSecret();
  } catch {
    return null;
  }

  const rawToken = await verifySignedSessionCookie(rawCookie, secret);
  if (!rawToken) {
    return null;
  }

  const tokenHash = hashToken(rawToken);
  const store = getAuthStore();
  const found = await store.findSessionWithUserByTokenHash(tokenHash);

  if (!found) {
    return null;
  }

  if (found.expiresAt <= new Date() || !found.user.isActive) {
    await store.deleteSessionById(found.sessionId);
    return null;
  }

  return {
    sessionId: found.sessionId,
    expiresAt: found.expiresAt,
    user: found.user,
  };
}

export async function requireAuth(): Promise<AuthenticatedSession> {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export async function revokeSessionByCookie(): Promise<string | null> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawCookie) {
    await clearSessionCookie();
    return null;
  }

  let revokedUserId: string | null = null;
  try {
    const secret = getAuthSecret();
    const rawToken = await verifySignedSessionCookie(rawCookie, secret);
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      revokedUserId = await getAuthStore().deleteSessionByTokenHash(tokenHash);
    }
  } catch {
    // Still clear cookie even if lookup fails
  }

  await clearSessionCookie();
  return revokedUserId;
}
