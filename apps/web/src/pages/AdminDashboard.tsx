import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import "../App.css";
import AdminSideBar, { type AdminTab } from "../components/AdminSideBar";
import DishImage from "../components/DishImage";
import {
  API_URL,
  HttpError,
  formatPrice,
  isValidMenuImageInput,
  requestJson,
  resolveImageUrl,
  uploadMenuImage,
  type AdminCategory,
  type AdminOrder,
  type DiningTable,
  type MenuItem,
  type OrderStatus,
  type PaymentStatus,
  type TableQrLink,
} from "../services/api";

type AdminMenuCategory = {
  id: string;
  name: string;
  items: MenuItem[];
};

type MenuResponse = {
  restaurant: { name: string; currency: string };
  categories: AdminMenuCategory[];
};

type FoodForm = {
  name: string;
  description: string;
  price: string;
  imageUrl: string;
  categoryId: string;
};

const emptyForm: FoodForm = {
  name: "",
  description: "",
  price: "",
  imageUrl: "",
  categoryId: "",
};

const ORDER_STATUSES: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "SERVED",
  "CANCELLED",
];

const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "READY",
];

type RenderedQrLink = TableQrLink & { qrDataUrl: string };

function playOrderNotificationSound() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.08, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(660, now, 0.14);
    playTone(880, now + 0.15, 0.22);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore browser autoplay restrictions.
  }
}

async function renderQrLinks(links: TableQrLink[]): Promise<RenderedQrLink[]> {
  return Promise.all(
    links.map(async (link) => ({
      ...link,
      qrDataUrl: await QRCode.toDataURL(link.menuUrl, {
        width: 220,
        margin: 2,
      }),
    })),
  );
}

function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<AdminTab>("menu");
  const [categories, setCategories] = useState<AdminMenuCategory[]>([]);
  const [allCategories, setAllCategories] = useState<AdminCategory[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [restaurantName, setRestaurantName] = useState("IBA");
  const [currency, setCurrency] = useState("ETB");
  const [loading, setLoading] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [orderFilter, setOrderFilter] = useState<"all" | "active" | OrderStatus>(
    "all",
  );
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FoodForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [newTableNumber, setNewTableNumber] = useState("");
  const [creatingTable, setCreatingTable] = useState(false);
  const [qrLinks, setQrLinks] = useState<RenderedQrLink[]>([]);
  const [generatingQrs, setGeneratingQrs] = useState(false);
  const [copiedTableNumber, setCopiedTableNumber] = useState<string | null>(
    null,
  );
  const [imagePreviewFailed, setImagePreviewFailed] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formError, setFormError] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const items = categories.flatMap((category) =>
    category.items.map((item) => ({
      ...item,
      categoryId: item.categoryId || category.id,
      category: item.category || { id: category.id, name: category.name },
    })),
  );

  const adminRequest = useCallback(
    async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
      const response = await fetch(`${API_URL}${path}`, {
        ...options,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...options.headers,
        },
      });

      if (!response.ok) {
        if (response.status === 401) setIsAuthenticated(false);
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || `Request failed (${response.status}).`);
      }

      if (response.status === 204) return null as T;
      return response.json() as Promise<T>;
    },
    [],
  );

  const loadMenuAndCategories = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const [menuData, categoryData] = await Promise.all([
        adminRequest<MenuResponse>("/api/admin/menu-items"),
        adminRequest<{ categories: AdminCategory[] }>("/api/admin/categories"),
      ]);
      setRestaurantName(menuData.restaurant.name);
      setCurrency(menuData.restaurant.currency || "ETB");
      setCategories(menuData.categories);
      setAllCategories(categoryData.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load menu.");
    } finally {
      setLoading(false);
    }
  }, [adminRequest]);

  const loadOrders = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingOrders(true);
      try {
        const data = await adminRequest<{ orders: AdminOrder[] }>(
          "/api/admin/orders",
        );
        setOrders(data.orders);
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : "Unable to load orders.",
          );
        }
      } finally {
        if (!silent) setLoadingOrders(false);
      }
    },
    [adminRequest],
  );

  useEffect(() => {
    fetch(`${API_URL}/api/admin/session`, { credentials: "include" })
      .then((response) => setIsAuthenticated(response.ok))
      .catch(() => setError("Could not connect to the restaurant API."))
      .finally(() => {
        setCheckingSession(false);
      });
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;

    let active = true;

    Promise.all([
      requestJson<MenuResponse>("/api/admin/menu-items", {
        credentials: "include",
      }),
      requestJson<{ categories: AdminCategory[] }>("/api/admin/categories", {
        credentials: "include",
      }),
      requestJson<{ orders: AdminOrder[] }>("/api/admin/orders", {
        credentials: "include",
      }),
      requestJson<{ tables: DiningTable[] }>("/api/admin/tables", {
        credentials: "include",
      }),
    ])
      .then(([menuData, categoryData, ordersData, tablesData]) => {
        if (!active) return;
        setRestaurantName(menuData.restaurant.name);
        setCurrency(menuData.restaurant.currency || "ETB");
        setCategories(menuData.categories);
        setAllCategories(categoryData.categories);
        setOrders(ordersData.orders);
        setTables(tablesData.tables);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Unable to load workspace.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const source = new EventSource(`${API_URL}/api/admin/orders/events`, {
      withCredentials: true,
    });

    const upsertOrder = (incoming: AdminOrder) => {
      setOrders((prev) => {
        const exists = prev.some((order) => order.id === incoming.id);
        if (exists) {
          return prev.map((order) =>
            order.id === incoming.id ? incoming : order,
          );
        }
        return [incoming, ...prev].slice(0, 100);
      });
    };

    source.addEventListener("connected", () => {
      setLiveConnected(true);
    });

    source.addEventListener("order.created", (event) => {
      try {
        const parsed = JSON.parse(
          (event as MessageEvent<string>).data,
        ) as { order?: AdminOrder };
        if (parsed.order) {
          upsertOrder(parsed.order);
          setNotice(
            `New order #${parsed.order.id.slice(-6).toUpperCase()} from Table ${parsed.order.diningTable.tableNumber}!`,
          );
          if (soundEnabled) {
            playOrderNotificationSound();
          }
        }
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    source.addEventListener("order.updated", (event) => {
      try {
        const parsed = JSON.parse(
          (event as MessageEvent<string>).data,
        ) as { order?: AdminOrder };
        if (parsed.order) {
          upsertOrder(parsed.order);
        }
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    source.onerror = () => {
      setLiveConnected(false);
    };

    return () => {
      setLiveConnected(false);
      source.close();
    };
  }, [isAuthenticated, soundEnabled]);

  useEffect(() => {
    if (!showForm && !showCategoryModal) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowForm(false);
        setShowCategoryModal(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [showCategoryModal, showForm]);

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthenticating(true);
    setError("");

    try {
      const response = await fetch(`${API_URL}/api/admin/session`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(data?.error || `Sign in failed (${response.status}).`);
      }

      setLoading(true);
      setPassword("");
      setIsAuthenticated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setAuthenticating(false);
    }
  }

  async function signOut() {
    try {
      await fetch(`${API_URL}/api/admin/session`, {
        method: "DELETE",
        credentials: "include",
      });
    } catch {
      setError("Could not reach the API while signing out.");
    } finally {
      setIsAuthenticated(false);
      setCategories([]);
      setAllCategories([]);
      setOrders([]);
      setTables([]);
      setQrLinks([]);
    }
  }

  async function generateAllTableQrs() {
    setGeneratingQrs(true);
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{ tables: TableQrLink[] }>(
        "/api/admin/tables/qr-tokens",
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      setQrLinks(await renderQrLinks(data.tables));
      setNotice(
        "New QR links generated for all active tables. Previous QR codes have been replaced.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate table QR links.",
      );
    } finally {
      setGeneratingQrs(false);
    }
  }

  async function rotateSingleTableQr(table: DiningTable) {
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{ qrLink: TableQrLink }>(
        `/api/admin/tables/${table.id}/qr-token`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      const [rendered] = await renderQrLinks([data.qrLink]);
      setQrLinks((prev) => [
        rendered,
        ...prev.filter((item) => item.tableNumber !== rendered.tableNumber),
      ]);
      setNotice(
        `Generated a new QR code for Table ${table.tableNumber}. Save or print it now.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not rotate table QR link.",
      );
    }
  }

  async function createTable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newTableNumber.trim()) return;
    setCreatingTable(true);
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{
        table: DiningTable;
        qrLink: TableQrLink;
      }>("/api/admin/tables", {
        method: "POST",
        body: JSON.stringify({ tableNumber: newTableNumber.trim() }),
      });
      const [rendered] = await renderQrLinks([data.qrLink]);
      setTables((prev) => [...prev, data.table]);
      setQrLinks((prev) => [
        rendered,
        ...prev.filter((item) => item.tableNumber !== rendered.tableNumber),
      ]);
      setNewTableNumber("");
      setNotice(`Table ${data.table.tableNumber} created with a ready QR code.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create table.");
    } finally {
      setCreatingTable(false);
    }
  }

  async function toggleTableActive(table: DiningTable) {
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{ table: DiningTable }>(
        `/api/admin/tables/${table.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ isActive: !table.isActive }),
        },
      );
      setTables((prev) =>
        prev.map((entry) => (entry.id === table.id ? data.table : entry)),
      );
      setNotice(
        `Table ${data.table.tableNumber} is now ${data.table.isActive ? "active" : "inactive"}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update table status.",
      );
    }
  }

  async function updateOrderStatus(orderId: string, status: OrderStatus) {
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{ order: AdminOrder }>(
        `/api/admin/orders/${orderId}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
      );
      setOrders((prev) =>
        prev.map((order) => (order.id === orderId ? data.order : order)),
      );
      setNotice(`Order #${orderId.slice(-6).toUpperCase()} marked ${status}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update order status.",
      );
    }
  }

  async function updatePaymentStatus(
    orderId: string,
    paymentStatus: PaymentStatus,
  ) {
    setError("");
    setNotice("");
    try {
      const data = await adminRequest<{ order: AdminOrder }>(
        `/api/admin/orders/${orderId}/payment`,
        {
          method: "PATCH",
          body: JSON.stringify({ paymentStatus }),
        },
      );
      setOrders((prev) =>
        prev.map((order) => (order.id === orderId ? data.order : order)),
      );
      setNotice(
        `Order #${orderId.slice(-6).toUpperCase()} payment marked ${paymentStatus}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update payment status.",
      );
    }
  }

  async function createCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newCategoryName.trim()) return;
    setSavingCategory(true);
    setError("");
    setNotice("");
    try {
      await adminRequest("/api/admin/categories", {
        method: "POST",
        body: JSON.stringify({
          name: newCategoryName.trim(),
          sortOrder: allCategories.length,
        }),
      });
      setNewCategoryName("");
      await loadMenuAndCategories();
      setNotice("Category created.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create category.",
      );
    } finally {
      setSavingCategory(false);
    }
  }

  async function toggleCategoryActive(category: AdminCategory) {
    setError("");
    setNotice("");
    try {
      await adminRequest(`/api/admin/categories/${category.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !category.isActive }),
      });
      await loadMenuAndCategories();
      setNotice(
        `Category "${category.name}" is now ${category.isActive ? "hidden" : "active"}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update category.",
      );
    }
  }

  function openCreateForm() {
    setEditingId(null);
    setImagePreviewFailed(false);
    setUploadingImage(false);
    setIsDragOver(false);
    setFormError("");
    setForm({
      ...emptyForm,
      categoryId: categories[0]?.id || "",
    });
    setShowForm(true);
    setError("");
    setNotice("");
  }

  function openEditForm(item: MenuItem) {
    setEditingId(item.id);
    setImagePreviewFailed(false);
    setUploadingImage(false);
    setIsDragOver(false);
    setFormError("");
    setForm({
      name: item.name,
      description: item.description || "",
      price: (item.priceMinor / 100).toFixed(2),
      imageUrl: item.imageUrl || "",
      categoryId: item.categoryId || "",
    });
    setShowForm(true);
    setError("");
    setNotice("");
  }

  async function handleImageFile(file: File) {
    setFormError("");
    setImagePreviewFailed(false);
    setUploadingImage(true);
    try {
      const uploadedUrl = await uploadMenuImage(file);
      setForm((prev) => ({ ...prev, imageUrl: uploadedUrl }));
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        setShowForm(false);
        setIsAuthenticated(false);
        setError("Your session expired. Please sign in again.");
        return;
      }
      setFormError(
        err instanceof Error ? err.message : "Could not upload the photo.",
      );
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function saveItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    setError("");
    setNotice("");

    const price = Number(form.price);

    if (!Number.isFinite(price) || price <= 0) {
      setFormError("Enter a valid price greater than zero.");
      setSaving(false);
      return;
    }

    const trimmedImageUrl = form.imageUrl.trim();
    if (!trimmedImageUrl) {
      setFormError(
        "Every menu item must have a food picture. Upload a photo or paste an image URL.",
      );
      setSaving(false);
      return;
    }

    if (!isValidMenuImageInput(trimmedImageUrl)) {
      setFormError(
        "Enter a valid image URL (https://...) or upload a photo from your device.",
      );
      setSaving(false);
      return;
    }

    if (imagePreviewFailed) {
      setFormError(
        "The selected food picture failed to load. Check the URL or upload a photo.",
      );
      setSaving(false);
      return;
    }

    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        priceMinor: Math.round(price * 100),
        imageUrl: trimmedImageUrl,
        categoryId: form.categoryId,
      };

      if (!payload.name || !payload.categoryId) {
        throw new Error("Food name and category are required.");
      }

      await adminRequest(
        editingId
          ? `/api/admin/menu-items/${editingId}`
          : "/api/admin/menu-items",
        {
          method: editingId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );

      await loadMenuAndCategories();
      setShowForm(false);
      setNotice(editingId ? "Menu item updated." : "Menu item created.");
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not save the item.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleAvailability(item: MenuItem) {
    setError("");
    setNotice("");

    try {
      await adminRequest(`/api/admin/menu-items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      await loadMenuAndCategories();
      setNotice(
        `${item.name} is now ${item.isAvailable ? "unavailable" : "available"}.`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update availability.",
      );
    }
  }

  async function deleteItem(item: MenuItem) {
    if (!window.confirm(`Delete "${item.name}" from the menu?`)) return;

    setError("");
    setNotice("");

    try {
      await adminRequest(`/api/admin/menu-items/${item.id}`, {
        method: "DELETE",
      });
      await loadMenuAndCategories();
      setNotice(`${item.name} was deleted.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete the item.",
      );
    }
  }

  const filteredItems = items.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      (item.description || "").toLowerCase().includes(search.toLowerCase());

    const matchesFilter =
      filter === "all" ||
      (filter === "available" && item.isAvailable) ||
      (filter === "unavailable" && !item.isAvailable);

    return matchesSearch && matchesFilter;
  });

  const filteredOrders = orders.filter((order) => {
    if (orderFilter === "all") return true;
    if (orderFilter === "active") {
      return ACTIVE_ORDER_STATUSES.includes(order.status);
    }
    return order.status === orderFilter;
  });

  const activeOrderCount = orders.filter((order) =>
    ACTIVE_ORDER_STATUSES.includes(order.status),
  ).length;

  const breadcrumbLabel =
    activeTab === "menu"
      ? "Menu"
      : activeTab === "orders"
        ? "Orders"
        : "Tables & QR";

  if (checkingSession) {
    return (
      <main className="admin-login-page">
        <div className="loader" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="admin-login-page">
        <section className="admin-login-panel">
          <a className="admin-brand" href="/">
            <span className="admin-brand-mark">I</span>
            <span>
              iba<span className="admin-brand-dot">.</span>
            </span>
          </a>
          <p className="admin-eyebrow">RESTAURANT WORKSPACE</p>
          <h1>Sign in</h1>
          <p className="admin-subtitle">Use your restaurant admin account.</p>
          {error && <div className="admin-alert error">{error}</div>}
          <form onSubmit={signIn}>
            <label>
              Email
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button
              className="admin-primary-button"
              type="submit"
              disabled={authenticating}
            >
              {authenticating ? "Signing in..." : "Sign in"}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className="admin-app">
      <AdminSideBar
        activeTab={activeTab}
        activeOrderCount={activeOrderCount}
        onSelectTab={(tab) => {
          setError("");
          setNotice("");
          setActiveTab(tab);
        }}
      />

      <main className="admin-main">
        <header className="admin-topbar">
          <div className="breadcrumb">
            Workspace <span>/</span> {breadcrumbLabel}
          </div>
          <div className="mobile-tab-bar" role="tablist" aria-label="Workspace sections">
            <button
              type="button"
              className={activeTab === "menu" ? "tab-chip active" : "tab-chip"}
              onClick={() => setActiveTab("menu")}
            >
              Menu
            </button>
            <button
              type="button"
              className={activeTab === "orders" ? "tab-chip active" : "tab-chip"}
              onClick={() => setActiveTab("orders")}
            >
              Orders {activeOrderCount > 0 ? `(${activeOrderCount})` : ""}
            </button>
            <button
              type="button"
              className={activeTab === "tables" ? "tab-chip active" : "tab-chip"}
              onClick={() => setActiveTab("tables")}
            >
              Tables
            </button>
          </div>
          <span className="restaurant-pill">
            <span className="admin-status-dot" />
            {restaurantName}
          </span>
          <button className="admin-signout" onClick={() => void signOut()}>
            Sign out
          </button>
        </header>

        <section className="admin-content">
          {error && (
            <div className="admin-alert error" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="alert-dismiss"
                onClick={() => setError("")}
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          )}
          {notice && (
            <div className="admin-alert success" role="status">
              <span>{notice}</span>
              <button
                type="button"
                className="alert-dismiss"
                onClick={() => setNotice("")}
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          )}

          {activeTab === "menu" && (
            <>
              <div className="admin-heading">
                <div>
                  <p className="admin-eyebrow">RESTAURANT MANAGEMENT</p>
                  <h1>Menu management</h1>
                  <p className="admin-subtitle">
                    Manage your dishes, categories, prices, and availability in
                    one place.
                  </p>
                </div>
                <div className="heading-actions">
                  <button
                    type="button"
                    className="refresh-button"
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setShowCategoryModal(true);
                    }}
                  >
                    Manage categories
                  </button>
                  <button
                    className="admin-primary-button"
                    onClick={openCreateForm}
                  >
                    <span>+</span> Add menu item
                  </button>
                </div>
              </div>

              <div className="admin-stats">
                <div className="stat-card">
                  <span className="stat-icon green-icon">▤</span>
                  <p>Total menu items</p>
                  <strong>{items.length}</strong>
                  <span className="stat-note">
                    Across {categories.length} active categories
                  </span>
                </div>
                <div className="stat-card">
                  <span className="stat-icon orange-icon">✓</span>
                  <p>Available now</p>
                  <strong>
                    {items.filter((item) => item.isAvailable).length}
                  </strong>
                  <span className="stat-note">Visible to customers</span>
                </div>
                <div className="stat-card">
                  <span className="stat-icon red-icon">⊘</span>
                  <p>Unavailable</p>
                  <strong>
                    {items.filter((item) => !item.isAvailable).length}
                  </strong>
                  <span className="stat-note">Temporarily sold out</span>
                </div>
              </div>

              <section className="admin-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Your menu</h2>
                    <p>Food items customers can browse.</p>
                  </div>
                  <button
                    className="refresh-button"
                    onClick={() => void loadMenuAndCategories()}
                  >
                    ↻ Refresh
                  </button>
                </div>

                <div className="table-toolbar">
                  <label className="admin-search">
                    <span aria-hidden="true">
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.3-4.3" />
                      </svg>
                    </span>
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search food items..."
                    />
                  </label>

                  <select
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  >
                    <option value="all">All items</option>
                    <option value="available">Available</option>
                    <option value="unavailable">Unavailable</option>
                  </select>
                </div>

                {loading ? (
                  <div className="admin-empty">Loading menu items...</div>
                ) : filteredItems.length === 0 ? (
                  <div className="admin-empty">
                    <span>🍽️</span>
                    <strong>No menu items found</strong>
                    <p>Try a different search or add your first food item.</p>
                  </div>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>FOOD ITEM</th>
                          <th>CATEGORY</th>
                          <th>PRICE</th>
                          <th>STATUS</th>
                          <th>ACTIONS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredItems.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <div className="admin-food-cell">
                                <div className="admin-food-thumb">
                                  <DishImage
                                    imageUrl={item.imageUrl}
                                    alt={item.name}
                                    loading="lazy"
                                    fallback="🍽️"
                                  />
                                </div>
                                <div>
                                  <strong>{item.name}</strong>
                                  <span>
                                    {item.description || "No description"}
                                  </span>
                                  {!item.imageUrl && (
                                    <small className="missing-photo-tag">
                                      Photo required
                                    </small>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className="category-tag">
                                {item.category?.name || "Uncategorized"}
                              </span>
                            </td>
                            <td className="price-cell">
                              {formatPrice(item.priceMinor, currency)}
                            </td>
                            <td>
                              <button
                                className={
                                  item.isAvailable
                                    ? "availability available"
                                    : "availability unavailable"
                                }
                                onClick={() => void toggleAvailability(item)}
                                title="Click to change availability"
                              >
                                <span />
                                {item.isAvailable ? "Available" : "Sold out"}
                              </button>
                            </td>
                            <td>
                              <div className="action-buttons">
                                <button
                                  className="edit-action"
                                  onClick={() => openEditForm(item)}
                                >
                                  Edit
                                </button>
                                <button
                                  className="delete-action"
                                  onClick={() => void deleteItem(item)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="panel-footer">
                  Showing {filteredItems.length} of {items.length} items
                </div>
              </section>
            </>
          )}

          {activeTab === "orders" && (
            <>
              <div className="admin-heading">
                <div>
                  <p className="admin-eyebrow">KITCHEN &amp; SERVICE</p>
                  <h1>Live orders</h1>
                  <p className="admin-subtitle">
                    Review incoming table orders, advance preparation status,
                    and mark cash payments received.
                  </p>
                </div>
                <div className="heading-actions">
                  <span
                    className={
                      liveConnected ? "live-pill online" : "live-pill offline"
                    }
                  >
                    <span />
                    {liveConnected ? "Live updates" : "Reconnecting..."}
                  </span>
                  <button
                    type="button"
                    className="refresh-button"
                    onClick={() => setSoundEnabled((prev) => !prev)}
                  >
                    {soundEnabled ? "Sound: On" : "Sound: Off"}
                  </button>
                  <button
                    className="refresh-button"
                    onClick={() => void loadOrders()}
                    disabled={loadingOrders}
                  >
                    {loadingOrders ? "Refreshing..." : "↻ Refresh orders"}
                  </button>
                </div>
              </div>

              <div className="admin-stats">
                <div className="stat-card">
                  <span className="stat-icon orange-icon">◔</span>
                  <p>Active orders</p>
                  <strong>{activeOrderCount}</strong>
                  <span className="stat-note">Pending through ready</span>
                </div>
                <div className="stat-card">
                  <span className="stat-icon red-icon">!</span>
                  <p>Awaiting confirmation</p>
                  <strong>
                    {
                      orders.filter((order) => order.status === "PENDING")
                        .length
                    }
                  </strong>
                  <span className="stat-note">Needs kitchen review</span>
                </div>
                <div className="stat-card">
                  <span className="stat-icon green-icon">✓</span>
                  <p>Paid orders</p>
                  <strong>
                    {
                      orders.filter((order) => order.paymentStatus === "PAID")
                        .length
                    }
                  </strong>
                  <span className="stat-note">
                    Out of {orders.length} recent
                  </span>
                </div>
              </div>

              <section className="admin-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Recent orders</h2>
                    <p>
                      {liveConnected
                        ? "Connected to real-time order stream."
                        : "Connecting to live stream..."}
                    </p>
                  </div>
                  <select
                    aria-label="Filter orders by status"
                    value={orderFilter}
                    onChange={(event) =>
                      setOrderFilter(
                        event.target.value as "all" | "active" | OrderStatus,
                      )
                    }
                  >
                    <option value="all">All orders</option>
                    <option value="active">Active only</option>
                    {ORDER_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>

                {loadingOrders && orders.length === 0 ? (
                  <div className="admin-empty">Loading orders...</div>
                ) : filteredOrders.length === 0 ? (
                  <div className="admin-empty">
                    <span>🧾</span>
                    <strong>No orders match this filter</strong>
                    <p>
                      Orders placed by customers from table QR codes will appear
                      here.
                    </p>
                  </div>
                ) : (
                  <div className="orders-list">
                    {filteredOrders.map((order) => (
                      <article className="order-card" key={order.id}>
                        <div className="order-card-header">
                          <div>
                            <div className="order-card-title">
                              <strong>
                                Table {order.diningTable.tableNumber}
                              </strong>
                              <span className="order-id">
                                #{order.id.slice(-6).toUpperCase()}
                              </span>
                              <span
                                className={`order-pill status-${order.status.toLowerCase()}`}
                              >
                                {order.status}
                              </span>
                              <span
                                className={`order-pill payment-${order.paymentStatus.toLowerCase()}`}
                              >
                                {order.paymentMethod} · {order.paymentStatus}
                              </span>
                            </div>
                            <p className="order-meta">
                              {new Date(order.createdAt).toLocaleString()}
                              {order.customerName
                                ? ` · Guest: ${order.customerName}`
                                : ""}
                            </p>
                          </div>
                          <strong className="order-total">
                            {formatPrice(order.totalMinor, currency)}
                          </strong>
                        </div>

                        {order.note && (
                          <p className="order-note">Note: {order.note}</p>
                        )}

                        <ul className="order-items-list">
                          {order.items.map((line, index) => (
                            <li key={`${order.id}-item-${index}`}>
                              <span>
                                {line.quantity}× {line.itemName}
                              </span>
                              <span>
                                {formatPrice(line.lineTotalMinor, currency)}
                              </span>
                            </li>
                          ))}
                        </ul>

                        <div className="order-card-actions">
                          <label className="order-select-wrap">
                            <span>Order status</span>
                            <select
                              value={order.status}
                              onChange={(event) =>
                                void updateOrderStatus(
                                  order.id,
                                  event.target.value as OrderStatus,
                                )
                              }
                            >
                              <option value="PENDING" disabled>
                                PENDING
                              </option>
                              <option value="CONFIRMED">CONFIRMED</option>
                              <option value="PREPARING">PREPARING</option>
                              <option value="READY">READY</option>
                              <option value="SERVED">SERVED</option>
                              <option value="CANCELLED">CANCELLED</option>
                            </select>
                          </label>

                          <div className="action-buttons">
                            {order.paymentStatus !== "PAID" ? (
                              <button
                                type="button"
                                className="edit-action"
                                onClick={() =>
                                  void updatePaymentStatus(order.id, "PAID")
                                }
                              >
                                Mark Paid
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="delete-action"
                                onClick={() =>
                                  void updatePaymentStatus(order.id, "UNPAID")
                                }
                              >
                                Mark Unpaid
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {activeTab === "tables" && (
            <>
              <div className="admin-heading">
                <div>
                  <p className="admin-eyebrow">DINING FLOOR &amp; QR</p>
                  <h1>Tables &amp; QR codes</h1>
                  <p className="admin-subtitle">
                    Create dining tables, toggle table availability, and
                    generate scannable QR links.
                  </p>
                </div>
                <button
                  className="admin-primary-button"
                  onClick={() => void generateAllTableQrs()}
                  disabled={generatingQrs}
                >
                  {generatingQrs
                    ? "Generating..."
                    : "Rotate all active QR links"}
                </button>
              </div>

              <section className="admin-panel qr-management">
                <div className="panel-heading">
                  <div>
                    <h2>Dining tables</h2>
                    <p>Add new tables or rotate an individual table QR code.</p>
                  </div>
                  <form className="inline-create-form" onSubmit={createTable}>
                    <input
                      required
                      maxLength={20}
                      value={newTableNumber}
                      onChange={(event) =>
                        setNewTableNumber(event.target.value)
                      }
                      placeholder="New table # (e.g. 4)"
                      aria-label="New table number"
                    />
                    <button
                      type="submit"
                      className="admin-primary-button"
                      disabled={creatingTable}
                    >
                      {creatingTable ? "Adding..." : "+ Add table"}
                    </button>
                  </form>
                </div>

                {loading ? (
                  <div className="admin-empty">Loading tables...</div>
                ) : tables.length === 0 ? (
                  <div className="admin-empty">
                    <span>🪑</span>
                    <strong>No dining tables yet</strong>
                    <p>Add your first dining table above.</p>
                  </div>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>TABLE</th>
                          <th>ORDERS</th>
                          <th>STATUS</th>
                          <th>ACTIONS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tables.map((table) => (
                          <tr key={table.id}>
                            <td>
                              <strong>Table {table.tableNumber}</strong>
                            </td>
                            <td>{table._count.orders} orders</td>
                            <td>
                              <button
                                type="button"
                                className={
                                  table.isActive
                                    ? "availability available"
                                    : "availability unavailable"
                                }
                                onClick={() => void toggleTableActive(table)}
                              >
                                <span />
                                {table.isActive ? "Active" : "Inactive"}
                              </button>
                            </td>
                            <td>
                              <div className="action-buttons">
                                <button
                                  type="button"
                                  className="edit-action"
                                  disabled={!table.isActive}
                                  onClick={() => void rotateSingleTableQr(table)}
                                >
                                  Generate QR
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="admin-panel qr-management">
                <div className="panel-heading">
                  <div>
                    <h2>Generated QR codes</h2>
                    <p>
                      Download or copy links to print and place on each dining
                      table.
                    </p>
                  </div>
                  {qrLinks.length > 0 && (
                    <button
                      type="button"
                      className="refresh-button"
                      onClick={() => window.print()}
                    >
                      Print QR sheet
                    </button>
                  )}
                </div>

                {qrLinks.length > 0 ? (
                  <div className="qr-link-list">
                    <p className="qr-warning">
                      Save or print these QR codes now. For security, raw QR
                      tokens are shown only once. Generating a new token for a
                      table invalidates its previous QR code.
                    </p>
                    <div className="qr-cards-grid">
                      {qrLinks.map((link) => (
                        <div className="qr-card" key={link.tableNumber}>
                          <strong>Table {link.tableNumber}</strong>
                          <img
                            src={link.qrDataUrl}
                            alt={`QR code for Table ${link.tableNumber}`}
                          />
                          <input
                            readOnly
                            value={link.menuUrl}
                            aria-label={`QR link for table ${link.tableNumber}`}
                          />
                          <div className="action-buttons">
                            <button
                              type="button"
                              className="refresh-button"
                              onClick={() => {
                                void navigator.clipboard.writeText(
                                  link.menuUrl,
                                );
                                setCopiedTableNumber(link.tableNumber);
                                window.setTimeout(() => {
                                  setCopiedTableNumber((prev) =>
                                    prev === link.tableNumber ? null : prev,
                                  );
                                }, 1800);
                                setNotice(
                                  `Copied link for Table ${link.tableNumber}.`,
                                );
                              }}
                            >
                              {copiedTableNumber === link.tableNumber
                                ? "Copied ✓"
                                : "Copy link"}
                            </button>
                            <a
                              className="edit-action qr-download"
                              href={link.qrDataUrl}
                              download={`table-${link.tableNumber}-qr.png`}
                            >
                              Download PNG
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="admin-empty">
                    <span>▦</span>
                    <strong>No QR codes generated in this session</strong>
                    <p>
                      Click &ldquo;Generate QR&rdquo; on a table or &ldquo;Rotate
                      all active QR links&rdquo; above to display printable QR
                      codes.
                    </p>
                  </div>
                )}
              </section>
            </>
          )}
        </section>
      </main>

      {showForm && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowForm(false);
          }}
        >
          <section
            className="food-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="food-modal-title"
          >
            <div className="modal-heading">
              <div>
                <p className="admin-eyebrow">MENU EDITOR</p>
                <h2 id="food-modal-title">
                  {editingId ? "Edit menu item" : "Add menu item"}
                </h2>
              </div>
              <button
                className="modal-close"
                onClick={() => setShowForm(false)}
                aria-label="Close form"
              >
                ×
              </button>
            </div>

            <form onSubmit={saveItem}>
              {formError && (
                <div className="admin-alert error modal-inline-alert" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              <label>
                Food name *
                <input
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  placeholder="e.g. Doro Wat"
                />
              </label>

              <label>
                Category *
                <select
                  required
                  value={form.categoryId}
                  onChange={(event) =>
                    setForm({ ...form, categoryId: event.target.value })
                  }
                >
                  <option value="">Choose a category</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Price ({currency}) *
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.price}
                  onChange={(event) =>
                    setForm({ ...form, price: event.target.value })
                  }
                  placeholder="450.00"
                />
              </label>

              <label>
                Description
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={form.description}
                  onChange={(event) =>
                    setForm({ ...form, description: event.target.value })
                  }
                  placeholder="Describe the dish..."
                />
              </label>

              <div className="image-field-group">
                <div className="image-field-header">
                  <span>Food picture *</span>
                  {form.imageUrl.trim() && (
                    <button
                      type="button"
                      className="image-clear-btn"
                      disabled={uploadingImage || saving}
                      onClick={() => {
                        setForm({ ...form, imageUrl: "" });
                        setImagePreviewFailed(false);
                        setFormError("");
                      }}
                    >
                      Clear photo
                    </button>
                  )}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="sr-only-file-input"
                  aria-label="Upload food picture"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleImageFile(file);
                  }}
                />

                <div
                  className={
                    isDragOver ? "image-dropzone is-dragover" : "image-dropzone"
                  }
                  onDragOver={(event) => {
                    event.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setIsDragOver(false);
                    const file = event.dataTransfer.files?.[0];
                    if (file) void handleImageFile(file);
                  }}
                >
                  {form.imageUrl.trim() && !imagePreviewFailed ? (
                    <div className="modal-image-preview">
                      <img
                        key={resolveImageUrl(form.imageUrl.trim())}
                        src={resolveImageUrl(form.imageUrl.trim())}
                        alt="Dish preview"
                        onError={() => setImagePreviewFailed(true)}
                      />
                      <div className="modal-image-overlay">
                        <span className="image-source-pill">
                          {form.imageUrl
                            .trim()
                            .startsWith("/api/public/menu-images/")
                            ? "Uploaded photo"
                            : "Image ready"}
                        </span>
                        <button
                          type="button"
                          className="refresh-button"
                          disabled={uploadingImage || saving}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {uploadingImage ? "Uploading..." : "Replace photo"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="upload-trigger-area"
                      disabled={uploadingImage || saving}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <span className="upload-icon" aria-hidden="true">
                        📷
                      </span>
                      <strong>
                        {uploadingImage
                          ? "Optimizing & uploading photo..."
                          : "Upload dish photo from device"}
                      </strong>
                      <span>
                        Click or drag &amp; drop · JPG, PNG, WebP, or GIF (max 2
                        MB)
                      </span>
                    </button>
                  )}
                </div>

                <label className="image-url-sublabel">
                  Or paste image URL
                  <input
                    type="text"
                    value={form.imageUrl}
                    disabled={uploadingImage}
                    onChange={(event) => {
                      setImagePreviewFailed(false);
                      setFormError("");
                      setForm({ ...form, imageUrl: event.target.value });
                    }}
                    placeholder="https://example.com/food.jpg"
                  />
                </label>

                {form.imageUrl.trim() && imagePreviewFailed && (
                  <p className="field-error-text" role="alert">
                    Could not load image from this URL. Check the address or
                    upload a photo above.
                  </p>
                )}
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="cancel-button"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="admin-primary-button"
                  disabled={saving || uploadingImage}
                >
                  {saving
                    ? "Saving..."
                    : uploadingImage
                      ? "Uploading photo..."
                      : editingId
                        ? "Save changes"
                        : "Add item"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showCategoryModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowCategoryModal(false);
            }
          }}
        >
          <section
            className="food-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="category-modal-title"
          >
            <div className="modal-heading">
              <div>
                <p className="admin-eyebrow">MENU STRUCTURE</p>
                <h2 id="category-modal-title">Manage categories</h2>
              </div>
              <button
                className="modal-close"
                onClick={() => setShowCategoryModal(false)}
                aria-label="Close categories"
              >
                ×
              </button>
            </div>

            <form className="inline-create-form" onSubmit={createCategory}>
              <input
                required
                maxLength={60}
                value={newCategoryName}
                onChange={(event) => setNewCategoryName(event.target.value)}
                placeholder="New category name (e.g. Desserts)"
                aria-label="New category name"
              />
              <button
                type="submit"
                className="admin-primary-button"
                disabled={savingCategory}
              >
                {savingCategory ? "Adding..." : "Add"}
              </button>
            </form>

            <div className="category-manage-list">
              {allCategories.map((category) => (
                <div className="category-manage-row" key={category.id}>
                  <div>
                    <strong>{category.name}</strong>
                    <span>{category._count.items} items</span>
                  </div>
                  <button
                    type="button"
                    className={
                      category.isActive
                        ? "availability available"
                        : "availability unavailable"
                    }
                    onClick={() => void toggleCategoryActive(category)}
                  >
                    <span />
                    {category.isActive ? "Active" : "Hidden"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default AdminDashboard;
