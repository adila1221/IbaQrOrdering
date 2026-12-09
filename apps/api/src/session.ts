import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

export function createSessionToken(
  userId: string,
  secret: string,
  now = Date.now(),
) {
  const payload = Buffer.from(
    JSON.stringify({ userId, expiresAt: now + ADMIN_SESSION_MAX_AGE_MS }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
}

export function readSessionUserId(
  token: string,
  secret: string,
  now = Date.now(),
): string | null {
  const [payload, signature, ...extra] = token.split(".");
  if (!payload || !signature || extra.length > 0) return null;

  const expected = createHmac("sha256", secret).update(payload).digest();
  const provided = Buffer.from(signature, "base64url");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  ) {
    return null;
  }

  try {
    const session: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (
      typeof session === "object" &&
      session !== null &&
      "userId" in session &&
      typeof session.userId === "string" &&
      "expiresAt" in session &&
      typeof session.expiresAt === "number" &&
      session.expiresAt > now
    ) {
      return session.userId;
    }
  } catch {
    return null;
  }

  return null;
}
