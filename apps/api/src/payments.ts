import { createHmac, timingSafeEqual } from "node:crypto";

export type PaymentGatewayConfig = {
  chapaSecretKey?: string;
  chapaWebhookSecret?: string;
  chapaBaseUrl?: string;
  defaultEmail?: string;
  allowSandboxFallback: boolean;
  webBaseUrl: string;
  apiPublicUrl?: string;
  fetchImpl?: typeof fetch;
};

export type InitializeOnlinePaymentInput = {
  orderId: string;
  txRef: string;
  restaurantSlug: string;
  restaurantName: string;
  currency: string;
  totalMinor: number;
  tableToken: string;
  customerName: string | null;
  customerEmail: string | null;
};

export type InitializeOnlinePaymentResult = {
  provider: "CHAPA" | "SANDBOX";
  checkoutUrl: string;
};

export type VerifyChapaPaymentResult = {
  verified: boolean;
  status: "PAID" | "PENDING" | "FAILED";
  reason?: string;
};

function splitCustomerName(customerName: string | null) {
  const clean = (customerName || "").trim();
  if (!clean) return { firstName: "Guest", lastName: "Diner" };
  const parts = clean.split(/\s+/);
  return {
    firstName: parts[0] || "Guest",
    lastName: parts.slice(1).join(" ") || "Diner",
  };
}

export function buildCustomerMenuBasePath(webBaseUrl: string, slug: string) {
  const base = webBaseUrl.replace(/\/$/, "");
  return slug === "iba"
    ? base
    : `${base}/r/${encodeURIComponent(slug)}`;
}

export function isChapaConfigured(config: PaymentGatewayConfig): boolean {
  return Boolean(config.chapaSecretKey && config.chapaSecretKey.trim());
}

/**
 * Verifies a Chapa webhook signature using HMAC-SHA256 over the raw request body
 * (`x-chapa-signature`), or the secret self-signature fallback (`chapa-signature`).
 */
export function verifyChapaWebhookSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
): boolean {
  if (!secret) return false;

  const getHeader = (name: string) => {
    const val = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  };

  const xChapaSig = getHeader("x-chapa-signature")?.trim();
  const chapaSig = getHeader("chapa-signature")?.trim();

  if (xChapaSig) {
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    const a = Buffer.from(xChapaSig, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  if (chapaSig) {
    const expected = createHmac("sha256", secret).update(secret).digest("hex");
    const a = Buffer.from(chapaSig, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  return false;
}

export async function initializeOnlinePayment(
  input: InitializeOnlinePaymentInput,
  config: PaymentGatewayConfig,
): Promise<InitializeOnlinePaymentResult> {
  const menuBase = buildCustomerMenuBasePath(
    config.webBaseUrl,
    input.restaurantSlug,
  );
  const returnParams = new URLSearchParams({
    table: input.tableToken,
    orderId: input.orderId,
    tx_ref: input.txRef,
    payment: "verify",
  });
  const returnUrl = `${menuBase}?${returnParams.toString()}`;

  if (!isChapaConfigured(config)) {
    if (!config.allowSandboxFallback) {
      throw new Error("Online payments are not configured on this server.");
    }

    const sandboxParams = new URLSearchParams({
      orderId: input.orderId,
      ref: input.txRef,
      slug: input.restaurantSlug,
      table: input.tableToken,
      amountMinor: String(input.totalMinor),
      currency: input.currency,
    });
    return {
      provider: "SANDBOX",
      checkoutUrl: `${config.webBaseUrl.replace(/\/$/, "")}/payment/sandbox?${sandboxParams.toString()}`,
    };
  }

  const baseUrl = (config.chapaBaseUrl || "https://api.chapa.co").replace(
    /\/$/,
    "",
  );
  const fetchFn = config.fetchImpl ?? fetch;
  const { firstName, lastName } = splitCustomerName(input.customerName);
  const email = input.customerEmail || config.defaultEmail || "guest@iba.local";
  const callbackUrl = config.apiPublicUrl
    ? `${config.apiPublicUrl.replace(/\/$/, "")}/api/webhooks/chapa`
    : undefined;

  const response = await fetchFn(`${baseUrl}/v1/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.chapaSecretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: (input.totalMinor / 100).toFixed(2),
      currency: input.currency,
      email,
      first_name: firstName,
      last_name: lastName,
      tx_ref: input.txRef,
      ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      return_url: returnUrl,
      customization: {
        title: input.restaurantName.slice(0, 16),
        description: `Table order ${input.orderId.slice(-6)}`,
      },
    }),
  });

  const payload = (await response.json().catch(() => null)) as {
    status?: string;
    message?: unknown;
    data?: { checkout_url?: string };
  } | null;

  if (
    !response.ok ||
    payload?.status !== "success" ||
    !payload.data?.checkout_url
  ) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : "Unable to initialize Chapa payment";
    throw new Error(message);
  }

  return {
    provider: "CHAPA",
    checkoutUrl: payload.data.checkout_url,
  };
}

export async function verifyChapaTransaction(
  txRef: string,
  expectedCurrency: string,
  expectedTotalMinor: number,
  config: PaymentGatewayConfig,
): Promise<VerifyChapaPaymentResult> {
  if (!isChapaConfigured(config)) {
    return { verified: false, status: "PENDING", reason: "Chapa not configured" };
  }

  const baseUrl = (config.chapaBaseUrl || "https://api.chapa.co").replace(
    /\/$/,
    "",
  );
  const fetchFn = config.fetchImpl ?? fetch;
  const response = await fetchFn(
    `${baseUrl}/v1/transaction/verify/${encodeURIComponent(txRef)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.chapaSecretKey}`,
      },
    },
  );

  const payload = (await response.json().catch(() => null)) as {
    status?: string;
    data?: {
      status?: string;
      amount?: string | number;
      currency?: string;
      tx_ref?: string;
    };
  } | null;

  if (!response.ok || !payload?.data) {
    return {
      verified: false,
      status: "PENDING",
      reason: "Verification request failed",
    };
  }

  const txStatus = String(payload.data.status || "").toLowerCase();
  if (txStatus === "failed" || txStatus === "cancelled") {
    return { verified: true, status: "FAILED" };
  }

  if (txStatus !== "success") {
    return { verified: false, status: "PENDING" };
  }

  const paidAmountMinor = Math.round(Number(payload.data.amount) * 100);
  const currencyMatches =
    String(payload.data.currency || "").toUpperCase() ===
    expectedCurrency.toUpperCase();

  if (
    !currencyMatches ||
    !Number.isFinite(paidAmountMinor) ||
    paidAmountMinor < expectedTotalMinor
  ) {
    return {
      verified: false,
      status: "FAILED",
      reason: "Paid amount or currency mismatch",
    };
  }

  return { verified: true, status: "PAID" };
}
