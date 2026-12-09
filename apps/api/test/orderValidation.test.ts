import assert from "node:assert/strict";
import test from "node:test";
import { parseOrderPayload } from "../src/orderValidation.js";

const validToken = "a".repeat(64);

test("parseOrderPayload accepts a valid cash order payload", () => {
  const result = parseOrderPayload({
    tableToken: validToken,
    customerName: "  Abebe  ",
    note: " No onions ",
    paymentMethod: "CASH",
    items: [
      { menuItemId: "item-1", quantity: 2 },
      { menuItemId: "item-2", quantity: 1 },
    ],
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.customerName, "Abebe");
    assert.equal(result.data.note, "No onions");
    assert.equal(result.data.paymentMethod, "CASH");
    assert.equal(result.data.quantities.get("item-1"), 2);
    assert.equal(result.data.quantities.get("item-2"), 1);
  }
});

test("parseOrderPayload accepts ONLINE payment and validates optional email", () => {
  const valid = parseOrderPayload({
    tableToken: validToken,
    paymentMethod: "ONLINE",
    customerEmail: " Diner@Example.com ",
    items: [{ menuItemId: "item-1", quantity: 1 }],
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.paymentMethod, "ONLINE");
    assert.equal(valid.data.customerEmail, "diner@example.com");
  }

  const badEmail = parseOrderPayload({
    tableToken: validToken,
    paymentMethod: "ONLINE",
    customerEmail: "not-an-email",
    items: [{ menuItemId: "item-1", quantity: 1 }],
  });
  assert.equal(badEmail.ok, false);
});

test("parseOrderPayload rejects invalid table tokens and empty carts", () => {
  assert.equal(
    parseOrderPayload({
      tableToken: "short",
      items: [{ menuItemId: "item-1", quantity: 1 }],
    }).ok,
    false,
  );
  assert.equal(
    parseOrderPayload({
      tableToken: validToken,
      items: [],
    }).ok,
    false,
  );
});

test("parseOrderPayload rejects unsupported payment methods and duplicate items", () => {
  assert.equal(
    parseOrderPayload({
      tableToken: validToken,
      paymentMethod: "CARD",
      items: [{ menuItemId: "item-1", quantity: 1 }],
    }).ok,
    false,
  );
  assert.equal(
    parseOrderPayload({
      tableToken: validToken,
      items: [
        { menuItemId: "item-1", quantity: 1 },
        { menuItemId: "item-1", quantity: 2 },
      ],
    }).ok,
    false,
  );
});

test("parseOrderPayload enforces quantity bounds and field lengths", () => {
  assert.equal(
    parseOrderPayload({
      tableToken: validToken,
      items: [{ menuItemId: "item-1", quantity: 21 }],
    }).ok,
    false,
  );
  assert.equal(
    parseOrderPayload({
      tableToken: validToken,
      customerName: "x".repeat(81),
      items: [{ menuItemId: "item-1", quantity: 1 }],
    }).ok,
    false,
  );
});
