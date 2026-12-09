import type express from "express";

export type RealtimeOrderEventType = "order.created" | "order.updated";

export type RealtimeOrderPayload = {
  id: string;
  restaurantId: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  paymentProvider?: string | null;
  paymentReference?: string | null;
  checkoutUrl?: string | null;
  paidAt?: Date | string | null;
  customerName: string | null;
  note: string | null;
  subtotalMinor: number;
  totalMinor: number;
  createdAt: Date | string;
  updatedAt: Date | string;
  diningTable?: { tableNumber: string };
  tableNumber?: string;
  items: Array<{
    id?: string;
    menuItemId?: string | null;
    itemName: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
};

type SseClient = {
  res: express.Response;
  heartbeat: NodeJS.Timeout;
};

function writeSseEvent(res: express.Response, event: string, data: unknown) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function initSseResponse(res: express.Response) {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
}

/**
 * In-process Server-Sent Events hub that pushes live order creation and status
 * updates to connected admin dashboards and customer order trackers.
 */
export class OrderRealtimeHub {
  private adminClients = new Map<string, Set<SseClient>>();
  private orderClients = new Map<string, Set<SseClient>>();
  private readonly heartbeatMs: number;

  constructor(heartbeatMs = 25_000) {
    this.heartbeatMs = heartbeatMs;
  }

  subscribeAdmin(
    restaurantId: string,
    req: express.Request,
    res: express.Response,
  ) {
    initSseResponse(res);
    const client = this.registerClient(this.adminClients, restaurantId, res);
    writeSseEvent(res, "connected", { ok: true });

    req.on("close", () => {
      this.removeClient(this.adminClients, restaurantId, client);
    });
  }

  subscribeOrder(
    orderId: string,
    initialOrder: RealtimeOrderPayload,
    req: express.Request,
    res: express.Response,
  ) {
    initSseResponse(res);
    const client = this.registerClient(this.orderClients, orderId, res);
    writeSseEvent(res, "connected", {
      order: this.toCustomerOrder(initialOrder),
    });

    req.on("close", () => {
      this.removeClient(this.orderClients, orderId, client);
    });
  }

  publish(type: RealtimeOrderEventType, order: RealtimeOrderPayload) {
    const adminSet = this.adminClients.get(order.restaurantId);
    if (adminSet) {
      for (const client of adminSet) {
        writeSseEvent(client.res, type, { order });
      }
    }

    const orderSet = this.orderClients.get(order.id);
    if (orderSet) {
      const customerOrder = this.toCustomerOrder(order);
      for (const client of orderSet) {
        writeSseEvent(client.res, type, { order: customerOrder });
      }
    }
  }

  closeAll() {
    for (const set of this.adminClients.values()) {
      for (const client of set) {
        clearInterval(client.heartbeat);
        if (!client.res.writableEnded) client.res.end();
      }
    }
    for (const set of this.orderClients.values()) {
      for (const client of set) {
        clearInterval(client.heartbeat);
        if (!client.res.writableEnded) client.res.end();
      }
    }
    this.adminClients.clear();
    this.orderClients.clear();
  }

  private registerClient(
    map: Map<string, Set<SseClient>>,
    key: string,
    res: express.Response,
  ): SseClient {
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, this.heartbeatMs);

    const client: SseClient = { res, heartbeat };
    const existing = map.get(key) ?? new Set<SseClient>();
    existing.add(client);
    map.set(key, existing);
    return client;
  }

  private removeClient(
    map: Map<string, Set<SseClient>>,
    key: string,
    client: SseClient,
  ) {
    clearInterval(client.heartbeat);
    const set = map.get(key);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      map.delete(key);
    }
  }

  private toCustomerOrder(order: RealtimeOrderPayload) {
    return {
      id: order.id,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      paymentProvider: order.paymentProvider ?? null,
      checkoutUrl: order.checkoutUrl ?? null,
      paidAt: order.paidAt ?? null,
      customerName: order.customerName,
      note: order.note,
      subtotalMinor: order.subtotalMinor,
      totalMinor: order.totalMinor,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      tableNumber: order.diningTable?.tableNumber ?? order.tableNumber ?? "",
      items: order.items.map((item) => ({
        itemName: item.itemName,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        lineTotalMinor: item.lineTotalMinor,
      })),
    };
  }
}
