export const API_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

export type MenuItem = {
  id: string;
  name: string;
  description?: string | null;
  priceMinor: number;
  imageUrl?: string | null;
  isAvailable: boolean;
  categoryId?: string;
  category?: { id: string; name: string };
};

export type MenuCategory = {
  id: string;
  name: string;
  sortOrder?: number;
  items: MenuItem[];
};

export type RestaurantMenu = {
  restaurant: {
    id?: string;
    name: string;
    slug?: string;
    currency: string;
  };
  paymentOptions?: {
    cash: boolean;
    online: boolean;
    onlineProvider: "CHAPA" | "SANDBOX" | null;
  };
  table?: { tableNumber: string } | null;
  tableInvalid?: boolean;
  categories: MenuCategory[];
};

export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PREPARING"
  | "READY"
  | "SERVED"
  | "CANCELLED";

export type PaymentMethod = "CASH" | "ONLINE";

export type PaymentStatus =
  | "UNPAID"
  | "PENDING"
  | "PAID"
  | "FAILED"
  | "REFUNDED";

export type OrderLine = {
  id?: string;
  itemName: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
};

export type CustomerOrder = {
  id: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentProvider?: string | null;
  checkoutUrl?: string | null;
  paidAt?: string | null;
  customerName?: string | null;
  note?: string | null;
  subtotalMinor: number;
  totalMinor: number;
  createdAt: string;
  updatedAt?: string;
  tableNumber: string;
  items: OrderLine[];
};

export type AdminOrder = {
  id: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentProvider?: string | null;
  paymentReference?: string | null;
  paidAt?: string | null;
  customerName: string | null;
  note: string | null;
  subtotalMinor: number;
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
  diningTable: { tableNumber: string };
  items: OrderLine[];
};

export type AdminCategory = {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  _count: { items: number };
};

export type DiningTable = {
  id: string;
  tableNumber: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count: { orders: number };
};

export type TableQrLink = {
  tableNumber: string;
  token: string;
  menuUrl: string;
};

export function formatPrice(priceMinor: number, currency = "ETB") {
  return new Intl.NumberFormat("en-ET", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(priceMinor / 100);
}

export async function requestJson<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Request failed (${response.status}).`);
  }

  if (response.status === 204) {
    return null as T;
  }

  return response.json() as Promise<T>;
}
