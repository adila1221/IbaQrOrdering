import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIN_SESSION_MAX_AGE_MS,
  createSessionToken,
  readSessionUserId,
} from "../src/session.js";

const secret = "test-session-secret-that-is-at-least-32-characters";

test("session token preserves its user id before expiry", () => {
  const token = createSessionToken("user-123", secret, 1000);

  assert.equal(readSessionUserId(token, secret, 1001), "user-123");
});

test("session token is rejected after expiry", () => {
  const token = createSessionToken("user-123", secret, 1000);

  assert.equal(
    readSessionUserId(token, secret, 1000 + ADMIN_SESSION_MAX_AGE_MS),
    null,
  );
});

test("session token is rejected with a different secret", () => {
  const token = createSessionToken("user-123", secret, 1000);

  assert.equal(readSessionUserId(token, `${secret}-wrong`, 1001), null);
});

test("malformed and tampered session tokens are rejected", () => {
  const token = createSessionToken("user-123", secret, 1000);
  const tampered = `${token.slice(0, -1)}x`;

  assert.equal(readSessionUserId("not-a-token", secret, 1001), null);
  assert.equal(readSessionUserId(tampered, secret, 1001), null);
});
