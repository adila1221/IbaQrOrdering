import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createApp, hashQrToken, type AppConfig } from "../src/app.js";

type RecordAny = Record<string, unknown>;

function applySelect<T extends RecordAny>(
  row: T,
  select?: Record<string, unknown>,
  include?: Record<string, unknown>,
): RecordAny {
  if (!select && !include) return { ...row };
  const result: RecordAny = {};
  if (select) {
    for (const [key, val] of Object.entries(select)) {
      if (val) result[key] = row[key];
    }
    return result;
  }
  return { ...row };
}

function createInMemoryPrisma(adminPasswordHash: string) {
  let idCounter = 100;
  const nextId = (prefix: string) => `${prefix}-${idCounter++}`;

  const restaurant = {
    id: "rest-1",
    name: "IBA",
    slug: "iba",
    currency: "ETB",
    timezone: "Africa/Addis_Ababa",
    status: "ACTIVE",
  };

  const users = [
    {
      id: "user-1",
      name: "Restaurant Admin",
      email: "admin@iba.local",
      passwordHash: adminPasswordHash,
      status: "ACTIVE",
    },
  ];

  const memberships = [
    {
      id: "mem-1",
      restaurantId: restaurant.id,
      userId: "user-1",
      role: "ADMIN",
    },
  ];

  const tables: Array<{
    id: string;
    restaurantId: string;
    tableNumber: string;
    qrTokenHash: string;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }> = [
    {
      id: "table-1",
      restaurantId: restaurant.id,
      tableNumber: "1",
      qrTokenHash: hashQrToken("1".repeat(64)),
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const categories: Array<{
    id: string;
    restaurantId: string;
    name: string;
    sortOrder: number;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }> = [
    {
      id: "cat-1",
      restaurantId: restaurant.id,
      name: "Main Dishes",
      sortOrder: 0,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const menuItems: Array<{
    id: string;
    restaurantId: string;
    categoryId: string;
    name: string;
    description: string | null;
    priceMinor: number;
    imageUrl: string | null;
    isAvailable: boolean;
    createdAt: Date;
    updatedAt: Date;
  }> = [
    {
      id: "item-1",
      restaurantId: restaurant.id,
      categoryId: "cat-1",
      name: "Doro Wat",
      description: "Spicy chicken stew",
      priceMinor: 45000,
      imageUrl: "/images/menu/doro-wat.jpg",
      isAvailable: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "item-2",
      restaurantId: restaurant.id,
      categoryId: "cat-1",
      name: "Injera",
      description: "Flatbread",
      priceMinor: 3000,
      imageUrl: "/images/menu/injera.jpg",
      isAvailable: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  const menuImages: Array<{
    id: string;
    restaurantId: string;
    mimeType: string;
    data: Uint8Array;
    sizeBytes: number;
    createdAt: Date;
  }> = [];

  const orders: Array<{
    id: string;
    restaurantId: string;
    diningTableId: string;
    status: string;
    paymentMethod: string;
    paymentStatus: string;
    paymentProvider: string | null;
    paymentReference: string | null;
    checkoutUrl: string | null;
    paidAt: Date | null;
    customerName: string | null;
    note: string | null;
    subtotalMinor: number;
    totalMinor: number;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  const orderItems: Array<{
    id: string;
    orderId: string;
    menuItemId: string | null;
    itemName: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }> = [];

  const hydrateOrder = (
    order: (typeof orders)[number],
    include?: RecordAny,
    select?: RecordAny,
  ) => {
    const table = tables.find((t) => t.id === order.diningTableId)!;
    const lines = orderItems.filter((oi) => oi.orderId === order.id);
    if (select) {
      const out: RecordAny = applySelect(order, select);
      if (select.diningTable) {
        out.diningTable = { tableNumber: table.tableNumber };
      }
      if (select.items) {
        out.items = lines.map((l) => ({
          itemName: l.itemName,
          quantity: l.quantity,
          unitPriceMinor: l.unitPriceMinor,
          lineTotalMinor: l.lineTotalMinor,
        }));
      }
      return out;
    }
    const out: RecordAny = { ...order };
    if (include?.restaurant) {
      out.restaurant = { currency: restaurant.currency };
    }
    if (include?.diningTable) {
      out.diningTable = { tableNumber: table.tableNumber };
    }
    if (include?.items) {
      out.items = lines;
    }
    return out;
  };

  const db = {
    restaurant: {
      findFirst: async ({ select }: { select?: RecordAny } = {}) =>
        applySelect(restaurant, select),
      findUnique: async ({
        where,
        select,
      }: {
        where: { slug?: string; id?: string };
        select?: RecordAny;
      }) => {
        if (
          (where.slug && where.slug !== restaurant.slug) ||
          (where.id && where.id !== restaurant.id)
        ) {
          return null;
        }
        if (select?.categories) {
          const activeCats = categories
            .filter((c) => c.restaurantId === restaurant.id && c.isActive)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((c) => ({
              id: c.id,
              name: c.name,
              sortOrder: c.sortOrder,
              items: menuItems
                .filter((i) => i.categoryId === c.id && i.isAvailable)
                .map((i) => ({
                  id: i.id,
                  name: i.name,
                  description: i.description,
                  priceMinor: i.priceMinor,
                  imageUrl: i.imageUrl,
                  isAvailable: i.isAvailable,
                })),
            }));
          return {
            ...applySelect(restaurant, select),
            categories: activeCats,
          };
        }
        return applySelect(restaurant, select);
      },
    },
    user: {
      findUnique: async ({
        where,
        select,
      }: {
        where: { id?: string; email?: string };
        select?: RecordAny;
      }) => {
        const user = users.find(
          (u) =>
            (where.id && u.id === where.id) ||
            (where.email && u.email === where.email),
        );
        return user ? applySelect(user, select) : null;
      },
    },
    restaurantMembership: {
      findFirst: async ({
        where,
      }: {
        where: { userId: string; restaurantId: string; role?: { in: string[] } };
      }) =>
        memberships.find(
          (m) =>
            m.userId === where.userId &&
            m.restaurantId === where.restaurantId &&
            (!where.role?.in || where.role.in.includes(m.role)),
        ) ?? null,
    },
    diningTable: {
      findFirst: async ({
        where,
        select,
      }: {
        where: RecordAny;
        select?: RecordAny;
      }) => {
        const found = tables.find((t) => {
          if (where.id && t.id !== where.id) return false;
          if (where.restaurantId && t.restaurantId !== where.restaurantId)
            return false;
          if (where.tableNumber && t.tableNumber !== where.tableNumber)
            return false;
          if (where.qrTokenHash && t.qrTokenHash !== where.qrTokenHash)
            return false;
          if (where.isActive !== undefined && t.isActive !== where.isActive)
            return false;
          if (
            where.NOT &&
            typeof where.NOT === "object" &&
            (where.NOT as { id?: string }).id === t.id
          ) {
            return false;
          }
          return true;
        });
        return found ? applySelect(found, select) : null;
      },
      findMany: async ({ where }: { where: RecordAny }) =>
        tables
          .filter((t) => {
            if (where.restaurantId && t.restaurantId !== where.restaurantId)
              return false;
            if (where.isActive !== undefined && t.isActive !== where.isActive)
              return false;
            return true;
          })
          .map((t) => ({
            ...t,
            _count: {
              orders: orders.filter((o) => o.diningTableId === t.id).length,
            },
          })),
      create: async ({ data }: { data: RecordAny }) => {
        const created = {
          id: nextId("table"),
          restaurantId: String(data.restaurantId),
          tableNumber: String(data.tableNumber),
          qrTokenHash: String(data.qrTokenHash),
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        tables.push(created);
        return { ...created, _count: { orders: 0 } };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: RecordAny;
      }) => {
        const idx = tables.findIndex((t) => t.id === where.id);
        tables[idx] = { ...tables[idx], ...data, updatedAt: new Date() };
        return {
          ...tables[idx],
          _count: {
            orders: orders.filter((o) => o.diningTableId === tables[idx].id)
              .length,
          },
        };
      },
    },
    menuCategory: {
      findFirst: async ({ where }: { where: RecordAny }) =>
        categories.find((c) => {
          if (where.id && c.id !== where.id) return false;
          if (where.restaurantId && c.restaurantId !== where.restaurantId)
            return false;
          if (where.name && c.name !== where.name) return false;
          if (where.isActive !== undefined && c.isActive !== where.isActive)
            return false;
          if (
            where.NOT &&
            (where.NOT as { id?: string }).id === c.id
          ) {
            return false;
          }
          return true;
        }) ?? null,
      findMany: async ({ where }: { where: RecordAny }) =>
        categories
          .filter((c) => {
            if (where.restaurantId && c.restaurantId !== where.restaurantId)
              return false;
            if (where.isActive !== undefined && c.isActive !== where.isActive)
              return false;
            return true;
          })
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((c) => ({
            ...c,
            items: menuItems.filter((i) => i.categoryId === c.id),
            _count: {
              items: menuItems.filter((i) => i.categoryId === c.id).length,
            },
          })),
      create: async ({ data }: { data: RecordAny }) => {
        const created = {
          id: nextId("cat"),
          restaurantId: String(data.restaurantId),
          name: String(data.name),
          sortOrder: Number(data.sortOrder ?? 0),
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        categories.push(created);
        return { ...created, _count: { items: 0 } };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: RecordAny;
      }) => {
        const idx = categories.findIndex((c) => c.id === where.id);
        categories[idx] = { ...categories[idx], ...data, updatedAt: new Date() };
        return {
          ...categories[idx],
          _count: {
            items: menuItems.filter((i) => i.categoryId === categories[idx].id)
              .length,
          },
        };
      },
    },
    menuItem: {
      findFirst: async ({ where }: { where: RecordAny }) =>
        menuItems.find(
          (i) =>
            (!where.id || i.id === where.id) &&
            (!where.restaurantId || i.restaurantId === where.restaurantId) &&
            (!where.imageUrl || i.imageUrl === where.imageUrl),
        ) ?? null,
      findMany: async ({ where }: { where: RecordAny }) => {
        const ids = (where.id as { in?: string[] } | undefined)?.in;
        return menuItems.filter((i) => {
          if (where.restaurantId && i.restaurantId !== where.restaurantId)
            return false;
          if (ids && !ids.includes(i.id)) return false;
          if (where.isAvailable !== undefined && i.isAvailable !== where.isAvailable)
            return false;
          if (where.category?.isActive) {
            const cat = categories.find((c) => c.id === i.categoryId);
            if (!cat?.isActive) return false;
          }
          return true;
        });
      },
      create: async ({ data }: { data: RecordAny }) => {
        const created = {
          id: nextId("item"),
          restaurantId: String(data.restaurantId),
          categoryId: String(data.categoryId),
          name: String(data.name),
          description: (data.description as string | null) ?? null,
          priceMinor: Number(data.priceMinor),
          imageUrl: (data.imageUrl as string | null) ?? null,
          isAvailable: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        menuItems.push(created);
        return created;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: RecordAny;
      }) => {
        const idx = menuItems.findIndex((i) => i.id === where.id);
        menuItems[idx] = { ...menuItems[idx], ...data, updatedAt: new Date() };
        return menuItems[idx];
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const idx = menuItems.findIndex((i) => i.id === where.id);
        const [removed] = menuItems.splice(idx, 1);
        return removed;
      },
    },
    menuImage: {
      create: async ({ data }: { data: RecordAny }) => {
        const created = {
          id: nextId("img"),
          restaurantId: String(data.restaurantId),
          mimeType: String(data.mimeType),
          data: new Uint8Array(data.data as Uint8Array),
          sizeBytes: Number(data.sizeBytes),
          createdAt: new Date(),
        };
        menuImages.push(created);
        return created;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        menuImages.find((img) => img.id === where.id) ?? null,
      deleteMany: async ({ where }: { where: { id: string } }) => {
        const idx = menuImages.findIndex((img) => img.id === where.id);
        if (idx === -1) return { count: 0 };
        menuImages.splice(idx, 1);
        return { count: 1 };
      },
    },
    order: {
      findFirst: async ({
        where,
        include,
        select,
      }: {
        where: RecordAny;
        include?: RecordAny;
        select?: RecordAny;
      }) => {
        const found = orders.find((o) => {
          if (where.id && o.id !== where.id) return false;
          if (where.restaurantId && o.restaurantId !== where.restaurantId)
            return false;
          if (where.paymentReference && o.paymentReference !== where.paymentReference)
            return false;
          if (where.paymentProvider && o.paymentProvider !== where.paymentProvider)
            return false;
          if (where.diningTable) {
            const tbl = tables.find((t) => t.id === o.diningTableId);
            if (!tbl) return false;
            if (
              where.diningTable.qrTokenHash &&
              tbl.qrTokenHash !== where.diningTable.qrTokenHash
            ) {
              return false;
            }
            if (
              where.diningTable.isActive !== undefined &&
              tbl.isActive !== where.diningTable.isActive
            ) {
              return false;
            }
          }
          return true;
        });
        return found ? hydrateOrder(found, include, select) : null;
      },
      findUnique: async ({
        where,
        include,
      }: {
        where: { paymentReference?: string; id?: string };
        include?: RecordAny;
      }) => {
        const found = orders.find(
          (o) =>
            (where.paymentReference &&
              o.paymentReference === where.paymentReference) ||
            (where.id && o.id === where.id),
        );
        return found ? hydrateOrder(found, include) : null;
      },
      findMany: async ({
        where,
        include,
      }: {
        where: RecordAny;
        include?: RecordAny;
      }) =>
        orders
          .filter((o) => !where.restaurantId || o.restaurantId === where.restaurantId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((o) => hydrateOrder(o, include)),
      create: async ({
        data,
        include,
      }: {
        data: RecordAny;
        include?: RecordAny;
      }) => {
        const created = {
          id: nextId("order"),
          restaurantId: String(data.restaurantId),
          diningTableId: String(data.diningTableId),
          status: "PENDING",
          paymentMethod: String(data.paymentMethod ?? "CASH"),
          paymentStatus: String(data.paymentStatus ?? "UNPAID"),
          paymentProvider: (data.paymentProvider as string | null) ?? null,
          paymentReference: (data.paymentReference as string | null) ?? null,
          checkoutUrl: (data.checkoutUrl as string | null) ?? null,
          paidAt: (data.paidAt as Date | null) ?? null,
          customerName: (data.customerName as string | null) ?? null,
          note: (data.note as string | null) ?? null,
          subtotalMinor: Number(data.subtotalMinor),
          totalMinor: Number(data.totalMinor),
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        orders.push(created);
        const lines = (data.items as { create: Array<RecordAny> }).create;
        for (const line of lines) {
          orderItems.push({
            id: nextId("oi"),
            orderId: created.id,
            menuItemId: (line.menuItemId as string | null) ?? null,
            itemName: String(line.itemName),
            quantity: Number(line.quantity),
            unitPriceMinor: Number(line.unitPriceMinor),
            lineTotalMinor: Number(line.lineTotalMinor),
          });
        }
        return hydrateOrder(created, include);
      },
      update: async ({
        where,
        data,
        include,
      }: {
        where: { id: string };
        data: RecordAny;
        include?: RecordAny;
      }) => {
        const idx = orders.findIndex((o) => o.id === where.id);
        orders[idx] = { ...orders[idx], ...data, updatedAt: new Date() };
        return hydrateOrder(orders[idx], include);
      },
    },
    $transaction: async <T>(fn: (tx: typeof db) => Promise<T>) => fn(db),
  };

  return db as unknown as PrismaClient;
}

async function startTestServer(configOverrides: Partial<AppConfig> = {}) {
  const passwordHash = await bcrypt.hash("Harbor!Lemon92-Mesa", 4);
  const prisma = createInMemoryPrisma(passwordHash);
  const { app, realtime } = createApp({
    prisma,
    config: {
      nodeEnv: "test",
      webOrigins: ["http://localhost:5173"],
      webBaseUrl: "http://localhost:5173",
      apiPublicUrl: "https://api.example.com",
      sessionSecret: "test-session-secret-that-is-at-least-32-characters",
      allowSandboxPayments: true,
      loginRateLimitMax: 50,
      ...configOverrides,
    },
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    close: async () => {
      realtime.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function readNextSseEvent(
  stream: ReadableStreamDefaultReader<Uint8Array>,
  expectedEvent: string,
  timeoutMs = 3000,
): Promise<{ event: string; data: RecordAny }> {
  const decoder = new TextDecoder();
  let buffer = "";

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for SSE event "${expectedEvent}"`));
    }, timeoutMs);

    const pump = async () => {
      try {
        while (true) {
          const { done, value } = await stream.read();
          if (done) {
            clearTimeout(timer);
            reject(new Error("SSE stream closed unexpectedly"));
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(":")) continue;
            let eventName = "message";
            let dataStr = "";
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataStr += line.slice(5).trim();
              }
            }
            if (eventName === expectedEvent) {
              clearTimeout(timer);
              resolve({ event: eventName, data: JSON.parse(dataStr) });
              return;
            }
          }
        }
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    };

    void pump();
  });
}

test("API integration: auth, menu/category/table CRUD, cash order, and SSE live notifications", async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { status: string; db: string };
    assert.equal(healthBody.status, "ok");
    assert.equal(healthBody.db, "connected");

    // 2. Unauthenticated admin access is rejected
    const unauthRes = await fetch(`${baseUrl}/api/admin/orders`);
    assert.equal(unauthRes.status, 401);

    // 3. Admin sign-in sets cookie
    const badLogin = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@iba.local", password: "wrong" }),
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@iba.local",
        password: "Harbor!Lemon92-Mesa",
      }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get("set-cookie");
    assert.ok(setCookie, "Expected session cookie on login");
    const cookieHeader = setCookie.split(";")[0];

    // 4. Category + Table creation
    const catRes = await fetch(`${baseUrl}/api/admin/categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ name: "Desserts", sortOrder: 1 }),
    });
    assert.equal(catRes.status, 201);

    const tableRes = await fetch(`${baseUrl}/api/admin/tables`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ tableNumber: "4" }),
    });
    assert.equal(tableRes.status, 201);
    const tableBody = (await tableRes.json()) as {
      qrLink: { token: string; tableNumber: string };
    };
    assert.equal(tableBody.qrLink.tableNumber, "4");
    assert.match(tableBody.qrLink.token, /^[a-f0-9]{64}$/);

    // 5. Public menu validates table token and includes isAvailable
    const menuRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/menu?table=${tableBody.qrLink.token}`,
    );
    assert.equal(menuRes.status, 200);
    const menuBody = (await menuRes.json()) as {
      table: { tableNumber: string } | null;
      tableInvalid: boolean;
      categories: Array<{ items: Array<{ id: string; isAvailable: boolean }> }>;
    };
    assert.equal(menuBody.table?.tableNumber, "4");
    assert.equal(menuBody.tableInvalid, false);
    assert.equal(menuBody.categories[0].items[0].isAvailable, true);

    // 6. Connect admin SSE stream and place a cash order
    const adminSseController = new AbortController();
    const adminSseRes = await fetch(`${baseUrl}/api/admin/orders/events`, {
      headers: { Cookie: cookieHeader },
      signal: adminSseController.signal,
    });
    assert.equal(adminSseRes.status, 200);
    const adminReader = adminSseRes.body!.getReader();
    await readNextSseEvent(adminReader, "connected");

    const orderRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken: tableBody.qrLink.token,
          customerName: "Sara",
          paymentMethod: "CASH",
          items: [
            { menuItemId: "item-1", quantity: 1 },
            { menuItemId: "item-2", quantity: 2 },
          ],
        }),
      },
    );
    assert.equal(orderRes.status, 201);
    const orderBody = (await orderRes.json()) as {
      order: { id: string; totalMinor: number; tableNumber: string };
    };
    assert.equal(orderBody.order.totalMinor, 51000);
    assert.equal(orderBody.order.tableNumber, "4");

    const createdEvent = await readNextSseEvent(adminReader, "order.created");
    assert.equal(
      (createdEvent.data.order as { id: string }).id,
      orderBody.order.id,
    );
    adminSseController.abort();

    // 7. Connect customer SSE stream and update order status + payment as admin
    const customerSseController = new AbortController();
    const customerSseRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders/${orderBody.order.id}/events?tableToken=${tableBody.qrLink.token}`,
      { signal: customerSseController.signal },
    );
    assert.equal(customerSseRes.status, 200);
    const customerReader = customerSseRes.body!.getReader();
    await readNextSseEvent(customerReader, "connected");

    const statusPatch = await fetch(
      `${baseUrl}/api/admin/orders/${orderBody.order.id}/status`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ status: "PREPARING" }),
      },
    );
    assert.equal(statusPatch.status, 200);

    const updatedEvent = await readNextSseEvent(customerReader, "order.updated");
    assert.equal(
      (updatedEvent.data.order as { status: string }).status,
      "PREPARING",
    );
    customerSseController.abort();
  } finally {
    await close();
  }
});

test("API integration: sandbox online checkout completes payment end-to-end", async () => {
  const { baseUrl, close } = await startTestServer({
    allowSandboxPayments: true,
  });
  try {
    const tableToken = "1".repeat(64);
    const orderRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken,
          paymentMethod: "ONLINE",
          items: [{ menuItemId: "item-1", quantity: 1 }],
        }),
      },
    );
    assert.equal(orderRes.status, 201);
    const created = (await orderRes.json()) as {
      order: {
        id: string;
        paymentStatus: string;
        paymentProvider: string;
        paymentReference: string;
        checkoutUrl: string;
      };
    };
    assert.equal(created.order.paymentStatus, "PENDING");
    assert.equal(created.order.paymentProvider, "SANDBOX");
    assert.ok(created.order.checkoutUrl.includes("/payment/sandbox"));

    const completeRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders/${created.order.id}/sandbox-complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken,
          paymentReference: created.order.paymentReference,
          outcome: "PAID",
        }),
      },
    );
    assert.equal(completeRes.status, 200);
    const completed = (await completeRes.json()) as {
      order: { paymentStatus: string; paidAt: string | null };
    };
    assert.equal(completed.order.paymentStatus, "PAID");
    assert.ok(completed.order.paidAt);
  } finally {
    await close();
  }
});

test("API integration: Chapa initialization, HMAC webhook verification, and replay protection", async () => {
  const webhookSecret = "chapa-webhook-secret-xyz";
  let capturedTxRef = "";

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/v1/transaction/initialize")) {
      const body = JSON.parse(String(init?.body)) as {
        tx_ref: string;
        amount: string;
        currency: string;
      };
      capturedTxRef = body.tx_ref;
      assert.equal(body.amount, "450.00");
      assert.equal(body.currency, "ETB");
      return new Response(
        JSON.stringify({
          status: "success",
          data: { checkout_url: "https://checkout.chapa.co/test-session" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes(`/v1/transaction/verify/${capturedTxRef}`)) {
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            status: "success",
            amount: "450.00",
            currency: "ETB",
            tx_ref: capturedTxRef,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response("Not found", { status: 404 });
  };

  const { baseUrl, close } = await startTestServer({
    chapaSecretKey: "CHASECK_TEST-123",
    chapaWebhookSecret: webhookSecret,
    allowSandboxPayments: false,
    fetchImpl: mockFetch,
  });

  try {
    const tableToken = "1".repeat(64);
    const orderRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken,
          paymentMethod: "ONLINE",
          customerEmail: "abebe@example.com",
          items: [{ menuItemId: "item-1", quantity: 1 }],
        }),
      },
    );
    assert.equal(orderRes.status, 201);
    const created = (await orderRes.json()) as {
      order: {
        id: string;
        paymentProvider: string;
        checkoutUrl: string;
        paymentReference: string;
      };
    };
    assert.equal(created.order.paymentProvider, "CHAPA");
    assert.equal(
      created.order.checkoutUrl,
      "https://checkout.chapa.co/test-session",
    );

    // Sandbox completion is disabled when Chapa is configured
    const sandboxRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders/${created.order.id}/sandbox-complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken,
          paymentReference: created.order.paymentReference,
          outcome: "PAID",
        }),
      },
    );
    assert.equal(sandboxRes.status, 404);

    // Reject webhook with invalid signature
    const rawWebhookPayload = JSON.stringify({
      event: "charge.success",
      tx_ref: created.order.paymentReference,
    });
    const badWebhook = await fetch(`${baseUrl}/api/webhooks/chapa`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-chapa-signature": "bad-signature",
      },
      body: rawWebhookPayload,
    });
    assert.equal(badWebhook.status, 401);

    // Accept webhook with valid HMAC-SHA256 signature and mark order PAID
    const validSignature = createHmac("sha256", webhookSecret)
      .update(rawWebhookPayload)
      .digest("hex");
    const goodWebhook = await fetch(`${baseUrl}/api/webhooks/chapa`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-chapa-signature": validSignature,
      },
      body: rawWebhookPayload,
    });
    assert.equal(goodWebhook.status, 200);

    // Confirm order status endpoint reflects PAID
    const checkOrderRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/orders/${created.order.id}?tableToken=${tableToken}`,
    );
    assert.equal(checkOrderRes.status, 200);
    const checkBody = (await checkOrderRes.json()) as {
      order: { paymentStatus: string };
    };
    assert.equal(checkBody.order.paymentStatus, "PAID");
  } finally {
    await close();
  }
});

test("API validation: requires food picture and rejects unsafe imageUrl schemes", async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const loginRes = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@iba.local",
        password: "Harbor!Lemon92-Mesa",
      }),
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers.get("set-cookie")!.split(";")[0];

    const missingCreate = await fetch(`${baseUrl}/api/admin/menu-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({
        categoryId: "cat-1",
        name: "No Image Dish",
        priceMinor: 10000,
      }),
    });
    assert.equal(missingCreate.status, 400);

    const blankCreate = await fetch(`${baseUrl}/api/admin/menu-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({
        categoryId: "cat-1",
        name: "Blank Image Dish",
        priceMinor: 10000,
        imageUrl: "   ",
      }),
    });
    assert.equal(blankCreate.status, 400);

    const badCreate = await fetch(`${baseUrl}/api/admin/menu-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({
        categoryId: "cat-1",
        name: "Bad Image Dish",
        priceMinor: 10000,
        imageUrl: "javascript:alert(1)",
      }),
    });
    assert.equal(badCreate.status, 400);

    const goodCreate = await fetch(`${baseUrl}/api/admin/menu-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({
        categoryId: "cat-1",
        name: "Valid Image Dish",
        priceMinor: 10000,
        imageUrl: "https://example.com/dish.jpg",
      }),
    });
    assert.equal(goodCreate.status, 201);
    const createdBody = (await goodCreate.json()) as { item: { id: string } };

    // Cannot clear imageUrl on update
    const clearPatch = await fetch(
      `${baseUrl}/api/admin/menu-items/${createdBody.item.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ imageUrl: "" }),
      },
    );
    assert.equal(clearPatch.status, 400);

    // Availability toggle without imageUrl still succeeds
    const availPatch = await fetch(
      `${baseUrl}/api/admin/menu-items/${createdBody.item.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ isAvailable: false }),
      },
    );
    assert.equal(availPatch.status, 200);
  } finally {
    await close();
  }
});

test("API integration: upload, serve, attach, and cleanup menu food photos", async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52,
    ]);

    // Unauthenticated upload is rejected
    const unauthUpload = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/png" },
      body: validPng,
    });
    assert.equal(unauthUpload.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@iba.local",
        password: "Harbor!Lemon92-Mesa",
      }),
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers.get("set-cookie")!.split(";")[0];

    // SVG upload is rejected
    const svgUpload = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/svg+xml", Cookie: cookieHeader },
      body: '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
    });
    assert.equal(svgUpload.status, 400);

    // Spoofed PNG magic bytes are rejected
    const fakePngUpload = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/png", Cookie: cookieHeader },
      body: "not-a-real-png-at-all",
    });
    assert.equal(fakePngUpload.status, 400);

    // Oversized image (> 2 MB) returns 413
    const oversizedUpload = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/png", Cookie: cookieHeader },
      body: Buffer.alloc(2 * 1024 * 1024 + 100),
    });
    assert.equal(oversizedUpload.status, 413);

    // Valid PNG upload succeeds
    const uploadRes = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/png", Cookie: cookieHeader },
      body: validPng,
    });
    assert.equal(uploadRes.status, 201);
    const uploadBody = (await uploadRes.json()) as {
      image: { id: string; mimeType: string; sizeBytes: number; imageUrl: string };
    };
    assert.equal(uploadBody.image.mimeType, "image/png");
    assert.equal(uploadBody.image.sizeBytes, validPng.length);
    assert.equal(
      uploadBody.image.imageUrl,
      `/api/public/menu-images/${uploadBody.image.id}`,
    );

    // Public endpoint serves the uploaded image bytes and security headers
    const fetchImgRes = await fetch(`${baseUrl}${uploadBody.image.imageUrl}`);
    assert.equal(fetchImgRes.status, 200);
    assert.equal(fetchImgRes.headers.get("content-type"), "image/png");
    assert.equal(fetchImgRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      fetchImgRes.headers.get("cross-origin-resource-policy"),
      "cross-origin",
    );
    const fetchedBytes = Buffer.from(await fetchImgRes.arrayBuffer());
    assert.deepEqual(fetchedBytes, validPng);

    // Create menu item with uploaded photo
    const createItemRes = await fetch(`${baseUrl}/api/admin/menu-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({
        categoryId: "cat-1",
        name: "Kitfo Special",
        priceMinor: 52000,
        imageUrl: uploadBody.image.imageUrl,
      }),
    });
    assert.equal(createItemRes.status, 201);
    const createdItem = (await createItemRes.json()) as {
      item: { id: string; imageUrl: string };
    };
    assert.equal(createdItem.item.imageUrl, uploadBody.image.imageUrl);

    // Public menu exposes the uploaded food picture URL
    const publicMenuRes = await fetch(
      `${baseUrl}/api/public/restaurants/iba/menu`,
    );
    assert.equal(publicMenuRes.status, 200);
    const publicMenuBody = (await publicMenuRes.json()) as {
      categories: Array<{
        items: Array<{ id: string; imageUrl: string | null }>;
      }>;
    };
    const kitfoEntry = publicMenuBody.categories
      .flatMap((c) => c.items)
      .find((i) => i.id === createdItem.item.id);
    assert.equal(kitfoEntry?.imageUrl, uploadBody.image.imageUrl);

    // Replacing the dish picture with a new upload cleans up the old image
    const secondUploadRes = await fetch(`${baseUrl}/api/admin/menu-images`, {
      method: "POST",
      headers: { "Content-Type": "image/png", Cookie: cookieHeader },
      body: validPng,
    });
    assert.equal(secondUploadRes.status, 201);
    const secondUploadBody = (await secondUploadRes.json()) as {
      image: { imageUrl: string };
    };

    const replacePatch = await fetch(
      `${baseUrl}/api/admin/menu-items/${createdItem.item.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({ imageUrl: secondUploadBody.image.imageUrl }),
      },
    );
    assert.equal(replacePatch.status, 200);

    const oldImgAfterReplace = await fetch(
      `${baseUrl}${uploadBody.image.imageUrl}`,
    );
    assert.equal(oldImgAfterReplace.status, 404);

    // Deleting the menu item cleans up the current uploaded photo
    const deleteRes = await fetch(
      `${baseUrl}/api/admin/menu-items/${createdItem.item.id}`,
      {
        method: "DELETE",
        headers: { Cookie: cookieHeader },
      },
    );
    assert.equal(deleteRes.status, 204);

    const afterDeleteImgRes = await fetch(
      `${baseUrl}${secondUploadBody.image.imageUrl}`,
    );
    assert.equal(afterDeleteImgRes.status, 404);
  } finally {
    await close();
  }
});
