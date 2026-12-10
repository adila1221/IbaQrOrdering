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

export function resolveImageUrl(imageUrl?: string | null): string {
  if (!imageUrl) return "";
  if (imageUrl.startsWith("/api/")) {
    return `${API_URL}${imageUrl}`;
  }
  return imageUrl;
}

export function isValidMenuImageInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION_PX = 1200;

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Unable to read selected image."));
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function prepareMenuImageForUpload(
  file: File,
): Promise<{ blob: Blob; mimeType: string }> {
  const rawMime = file.type.toLowerCase();
  const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime || "image/jpeg";

  if (mimeType === "image/gif" && file.size <= MAX_UPLOAD_BYTES) {
    return { blob: file, mimeType };
  }

  if (file.size <= 400 * 1024 && ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return { blob: file, mimeType };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(
      1,
      MAX_DIMENSION_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
    );
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { blob: file, mimeType };
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const compressed =
      (await canvasToBlob(canvas, "image/jpeg", 0.86)) ||
      (await canvasToBlob(canvas, "image/jpeg", 0.72));
    if (compressed && compressed.size < file.size) {
      return { blob: compressed, mimeType: "image/jpeg" };
    }
    return { blob: file, mimeType };
  } catch {
    return { blob: file, mimeType };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function uploadMenuImage(file: File): Promise<string> {
  const normalizedType = file.type.toLowerCase();
  if (normalizedType && !ALLOWED_IMAGE_MIME_TYPES.has(normalizedType)) {
    throw new Error("Please select a JPEG, PNG, WebP, or GIF image.");
  }
  if (file.size === 0) {
    throw new Error("Selected image file is empty.");
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error("Image file is too large. Choose a file under 12 MB.");
  }

  const { blob, mimeType } = await prepareMenuImageForUpload(file);
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      "Image exceeds the 2 MB upload limit. Try a smaller photo.",
    );
  }

  const response = await fetch(`${API_URL}/api/admin/menu-images`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": mimeType,
    },
    body: blob,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new HttpError(
      data?.error || `Image upload failed (${response.status}).`,
      response.status,
    );
  }

  const data = (await response.json()) as {
    image: { imageUrl: string };
  };
  return data.image.imageUrl;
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
