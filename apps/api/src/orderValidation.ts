export type ParsedOrderPayload = {
  tableToken: string;
  customerName: string | null;
  customerEmail: string | null;
  note: string | null;
  paymentMethod: "CASH" | "ONLINE";
  quantities: Map<string, number>;
};

export function parseOrderPayload(
  body: unknown,
): { ok: true; data: ParsedOrderPayload } | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return {
      ok: false,
      error: "A valid table QR and at least one cart item are required",
    };
  }

  const {
    tableToken,
    items,
    customerName,
    customerEmail,
    note,
    paymentMethod,
  } = body as {
    tableToken?: unknown;
    items?: unknown;
    customerName?: unknown;
    customerEmail?: unknown;
    note?: unknown;
    paymentMethod?: unknown;
  };

  if (
    typeof tableToken !== "string" ||
    !/^[a-f0-9]{64}$/i.test(tableToken) ||
    !Array.isArray(items) ||
    items.length < 1 ||
    items.length > 30
  ) {
    return {
      ok: false,
      error: "A valid table QR and at least one cart item are required",
    };
  }

  const resolvedPaymentMethod: "CASH" | "ONLINE" =
    paymentMethod === undefined ? "CASH" : (paymentMethod as "CASH" | "ONLINE");
  if (
    paymentMethod !== undefined &&
    paymentMethod !== "CASH" &&
    paymentMethod !== "ONLINE"
  ) {
    return { ok: false, error: "Payment method must be CASH or ONLINE" };
  }

  if (
    (customerName !== undefined &&
      (typeof customerName !== "string" || customerName.length > 80)) ||
    (note !== undefined && (typeof note !== "string" || note.length > 500))
  ) {
    return { ok: false, error: "Customer name or order note is invalid" };
  }

  let normalizedEmail: string | null = null;
  if (customerEmail !== undefined && customerEmail !== "") {
    if (
      typeof customerEmail !== "string" ||
      customerEmail.trim().length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
    ) {
      return { ok: false, error: "Please enter a valid email address" };
    }
    normalizedEmail = customerEmail.trim().toLowerCase();
  }

  const quantities = new Map<string, number>();
  for (const entry of items) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as { menuItemId?: unknown }).menuItemId !== "string" ||
      !Number.isInteger((entry as { quantity?: unknown }).quantity) ||
      (entry as { quantity: number }).quantity < 1 ||
      (entry as { quantity: number }).quantity > 20
    ) {
      return {
        ok: false,
        error: "Each item needs a menuItemId and quantity from 1 to 20",
      };
    }

    const itemId = (entry as { menuItemId: string }).menuItemId;
    if (quantities.has(itemId)) {
      return { ok: false, error: "Duplicate cart items are not allowed" };
    }
    quantities.set(itemId, (entry as { quantity: number }).quantity);
  }

  return {
    ok: true,
    data: {
      tableToken,
      customerName:
        typeof customerName === "string" ? customerName.trim() || null : null,
      customerEmail: normalizedEmail,
      note: typeof note === "string" ? note.trim() || null : null,
      paymentMethod: resolvedPaymentMethod,
      quantities,
    },
  };
}
