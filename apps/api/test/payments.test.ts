import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  verifyChapaTransaction,
  verifyChapaWebhookSignature,
  type PaymentGatewayConfig,
} from "../src/payments.js";

test("verifyChapaWebhookSignature validates x-chapa-signature and chapa-signature", () => {
  const secret = "super-secret-webhook";
  const rawBody = Buffer.from('{"tx_ref":"iba-123"}', "utf8");
  const bodySig = createHmac("sha256", secret).update(rawBody).digest("hex");
  const selfSig = createHmac("sha256", secret).update(secret).digest("hex");

  assert.equal(
    verifyChapaWebhookSignature(rawBody, { "x-chapa-signature": bodySig }, secret),
    true,
  );
  assert.equal(
    verifyChapaWebhookSignature(rawBody, { "chapa-signature": selfSig }, secret),
    true,
  );
  assert.equal(
    verifyChapaWebhookSignature(rawBody, { "x-chapa-signature": "wrong" }, secret),
    false,
  );
  assert.equal(verifyChapaWebhookSignature(rawBody, {}, secret), false);
  assert.equal(
    verifyChapaWebhookSignature(rawBody, { "x-chapa-signature": bodySig }, ""),
    false,
  );
});

test("verifyChapaTransaction rejects amount or currency mismatch", async () => {
  const baseConfig: PaymentGatewayConfig = {
    chapaSecretKey: "CHASECK_TEST-123",
    allowSandboxFallback: false,
    webBaseUrl: "http://localhost:5173",
  };

  const underpaid = await verifyChapaTransaction("tx-1", "ETB", 45000, {
    ...baseConfig,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: "success",
          data: { status: "success", amount: "400.00", currency: "ETB" },
        }),
        { status: 200 },
      ),
  });
  assert.equal(underpaid.status, "FAILED");
  assert.equal(underpaid.verified, false);

  const wrongCurrency = await verifyChapaTransaction("tx-2", "ETB", 45000, {
    ...baseConfig,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status: "success",
          data: { status: "success", amount: "450.00", currency: "USD" },
        }),
        { status: 200 },
      ),
  });
  assert.equal(wrongCurrency.status, "FAILED");
  assert.equal(wrongCurrency.verified, false);
});
