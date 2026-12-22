export const SESSION_COOKIE_NAME = "erp_session";
export const SESSION_TTL_DAYS = 7;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + "=".repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(
  rawToken: string,
  secret: string
): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(rawToken));
  return `${rawToken}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySignedSessionCookie(
  cookieValue: string,
  secret: string
): Promise<string | null> {
  const parts = cookieValue.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [rawToken, signatureB64] = parts;
  if (!rawToken || !signatureB64 || rawToken.length < 32) {
    return null;
  }

  const sigBytes = fromBase64Url(signatureB64);
  if (!sigBytes) {
    return null;
  }

  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      new Uint8Array(sigBytes).buffer,
      encoder.encode(rawToken)
    );
    return valid ? rawToken : null;
  } catch {
    return null;
  }
}
