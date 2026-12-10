import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import "../App.css";
import DishImage from "../components/DishImage";
import MenuItemCard from "../components/MenuItemCard";
import {
  API_URL,
  formatPrice,
  requestJson,
  type CustomerOrder,
  type MenuItem,
  type OrderStatus,
  type PaymentMethod,
  type RestaurantMenu,
} from "../services/api";

const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "READY",
];

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: "Order received · Waiting for confirmation",
  CONFIRMED: "Confirmed by kitchen",
  PREPARING: "Being freshly prepared",
  READY: "Ready to serve",
  SERVED: "Served · Enjoy your meal!",
  CANCELLED: "Order cancelled",
};

const ORDER_STEPS: { key: OrderStatus; label: string }[] = [
  { key: "PENDING", label: "Received" },
  { key: "CONFIRMED", label: "Confirmed" },
  { key: "PREPARING", label: "Preparing" },
  { key: "READY", label: "Ready" },
];

function getOrderStepIndex(status: OrderStatus): number {
  if (status === "SERVED") return 4;
  return ORDER_STEPS.findIndex((step) => step.key === status);
}

function CustomerMenu() {
  const { slug: routeSlug } = useParams<{ slug?: string }>();
  const slug = routeSlug || "iba";
  const [menu, setMenu] = useState<RestaurantMenu | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCart, setShowCart] = useState(false);
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orderMessage, setOrderMessage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [activeOrder, setActiveOrder] = useState<CustomerOrder | null>(null);
  const [refreshingOrder, setRefreshingOrder] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);

  const [initialParams] = useState(() => {
    const search = new URLSearchParams(window.location.search);
    return {
      tableToken: search.get("table") || "",
      orderIdFromUrl: search.get("orderId") || "",
      shouldVerifyPayment: search.get("payment") === "verify",
    };
  });

  const { tableToken, orderIdFromUrl, shouldVerifyPayment } = initialParams;

  const storageKey = tableToken
    ? `qr_last_order_${slug}_${tableToken.slice(0, 12)}`
    : "";

  useEffect(() => {
    const controller = new AbortController();

    async function loadMenu() {
      try {
        setLoading(true);
        setError("");

        const query = tableToken
          ? `?table=${encodeURIComponent(tableToken)}`
          : "";
        const data = await requestJson<RestaurantMenu>(
          `/api/public/restaurants/${encodeURIComponent(slug)}/menu${query}`,
          { signal: controller.signal },
        );
        setMenu(data);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;

        setError(
          err instanceof Error
            ? err.message
            : "Something went wrong while loading the menu  .",
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadMenu();

    return () => controller.abort();
  }, [slug, tableToken]);

  const refreshOrderStatus = useCallback(
    async (orderId: string, silent = false) => {
      if (!tableToken) return;
      if (!silent) setRefreshingOrder(true);
      try {
        const data = await requestJson<{ order: CustomerOrder }>(
          `/api/public/restaurants/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}?tableToken=${encodeURIComponent(tableToken)}`,
        );
        setActiveOrder(data.order);
      } catch {
        if (!silent && storageKey) {
          localStorage.removeItem(storageKey);
          setActiveOrder(null);
        }
      } finally {
        if (!silent) setRefreshingOrder(false);
      }
    },
    [slug, storageKey, tableToken],
  );

  useEffect(() => {
    if (!storageKey || !tableToken) return;
    const targetOrderId = orderIdFromUrl || localStorage.getItem(storageKey);
    if (!targetOrderId) return;

    if (orderIdFromUrl) {
      localStorage.setItem(storageKey, orderIdFromUrl);
      const cleanUrl = `${window.location.pathname}?table=${encodeURIComponent(tableToken)}`;
      window.history.replaceState({}, "", cleanUrl);
    }

    let active = true;
    const requestPromise = shouldVerifyPayment
      ? requestJson<{ order: CustomerOrder }>(
          `/api/public/restaurants/${encodeURIComponent(slug)}/orders/${encodeURIComponent(targetOrderId)}/payment/verify`,
          {
            method: "POST",
            body: JSON.stringify({ tableToken }),
          },
        )
      : requestJson<{ order: CustomerOrder }>(
          `/api/public/restaurants/${encodeURIComponent(slug)}/orders/${encodeURIComponent(targetOrderId)}?tableToken=${encodeURIComponent(tableToken)}`,
        );

    requestPromise
      .then((data) => {
        if (active) setActiveOrder(data.order);
      })
      .catch(() => {
        // Ignore stale order references on load.
      });

    return () => {
      active = false;
    };
  }, [orderIdFromUrl, shouldVerifyPayment, slug, storageKey, tableToken]);

  const activeOrderId = activeOrder?.id || "";
  const shouldStreamOrder = Boolean(
    activeOrder &&
      tableToken &&
      (ACTIVE_ORDER_STATUSES.includes(activeOrder.status) ||
        activeOrder.paymentStatus === "PENDING"),
  );

  useEffect(() => {
    if (!shouldStreamOrder || !activeOrderId || !tableToken) {
      return;
    }

    const url = `${API_URL}/api/public/restaurants/${encodeURIComponent(slug)}/orders/${encodeURIComponent(activeOrderId)}/events?tableToken=${encodeURIComponent(tableToken)}`;
    const source = new EventSource(url);

    const handleOrderPayload = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as { order?: CustomerOrder };
        if (parsed.order) {
          setActiveOrder(parsed.order);
        }
      } catch {
        // Ignore malformed SSE payloads.
      }
    };

    source.addEventListener("connected", (event) => {
      setLiveConnected(true);
      handleOrderPayload(event as MessageEvent<string>);
    });
    source.addEventListener("order.updated", (event) => {
      handleOrderPayload(event as MessageEvent<string>);
    });
    source.onerror = () => {
      setLiveConnected(false);
    };

    return () => {
      setLiveConnected(false);
      source.close();
    };
  }, [activeOrderId, shouldStreamOrder, slug, tableToken]);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 480);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const modalOpen = showCart || Boolean(selectedItem);
    if (!modalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        setShowCart(false);
        setSelectedItem(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedItem, showCart, submitting]);

  const allItems = useMemo(
    () => menu?.categories.flatMap((category) => category.items) ?? [],
    [menu],
  );

  const visibleItems = useMemo(() => {
    const baseItems =
      selectedCategory === "all"
        ? allItems
        : menu?.categories.find((category) => category.id === selectedCategory)
            ?.items ?? [];

    const trimmed = searchQuery.trim().toLowerCase();
    if (!trimmed) return baseItems;

    return baseItems.filter(
      (item) =>
        item.name.toLowerCase().includes(trimmed) ||
        item.description?.toLowerCase().includes(trimmed),
    );
  }, [allItems, menu, searchQuery, selectedCategory]);

  const cartItems = allItems.filter((item) => (cart[item.id] ?? 0) > 0);
  const cartCount = cartItems.reduce((total, item) => total + cart[item.id], 0);
  const cartTotal = cartItems.reduce(
    (total, item) => total + item.priceMinor * cart[item.id],
    0,
  );
  const currency = menu?.restaurant.currency || "ETB";
  const onlineAvailable = Boolean(menu?.paymentOptions?.online);
  const onlineProvider = menu?.paymentOptions?.onlineProvider;

  function changeQuantity(itemId: string, amount: number) {
    setCart((current) => {
      const nextQuantity = (current[itemId] ?? 0) + amount;
      const updated = { ...current };

      if (nextQuantity <= 0) {
        delete updated[itemId];
      } else {
        updated[itemId] = nextQuantity;
      }

      return updated;
    });
  }

  async function submitOrder() {
    try {
      setSubmitting(true);
      setOrderMessage("");
      const data = await requestJson<{ order: CustomerOrder }>(
        `/api/public/restaurants/${encodeURIComponent(slug)}/orders`,
        {
          method: "POST",
          body: JSON.stringify({
            tableToken,
            customerName,
            customerEmail:
              paymentMethod === "ONLINE" && customerEmail.trim()
                ? customerEmail.trim()
                : undefined,
            note: orderNote,
            paymentMethod,
            items: cartItems.map((item) => ({
              menuItemId: item.id,
              quantity: cart[item.id],
            })),
          }),
        },
      );
      if (storageKey) {
        localStorage.setItem(storageKey, data.order.id);
      }
      setActiveOrder(data.order);
      setCart({});
      setCustomerName("");
      setCustomerEmail("");
      setOrderNote("");
      setShowCart(false);

      if (data.order.checkoutUrl) {
        window.location.assign(data.order.checkoutUrl);
      }
    } catch (err) {
      setOrderMessage(
        err instanceof Error
          ? err.message
          : "Could not place your order. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function dismissOrderTracker() {
    if (storageKey) {
      localStorage.removeItem(storageKey);
    }
    setActiveOrder(null);
  }

  if (loading) {
    return (
      <main className="restaurant-app" aria-busy="true" aria-label="Loading menu">
        <div className="topbar-wrap">
          <header className="topbar">
            <span className="skeleton-pill skeleton-brand" />
            <span className="skeleton-pill skeleton-table" />
          </header>
        </div>

        <section className="hero-skeleton" aria-hidden="true">
          <div className="skeleton-line skeleton-sm" />
          <div className="skeleton-line skeleton-xl" />
          <div className="skeleton-line skeleton-lg" />
          <div className="skeleton-line skeleton-btn" />
        </section>

        <section className="menu-section" aria-hidden="true">
          <div className="skeleton-chips">
            <span className="skeleton-pill skeleton-chip" />
            <span className="skeleton-pill skeleton-chip" />
            <span className="skeleton-pill skeleton-chip" />
            <span className="skeleton-pill skeleton-chip" />
          </div>
          <div className="food-grid">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div className="food-card skeleton-card" key={index}>
                <div className="skeleton-image" />
                <div className="food-info">
                  <div className="skeleton-line skeleton-title" />
                  <div className="skeleton-line skeleton-desc" />
                  <div className="skeleton-line skeleton-desc short" />
                  <div className="skeleton-footer">
                    <span className="skeleton-line skeleton-price" />
                    <span className="skeleton-pill skeleton-add" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    );
  }

  if (error || !menu) {
    return (
      <main className="status-page">
        <div className="status-icon">!</div>
        <h2>We couldn&apos;t load the menu</h2>
        <p>{error || "Restaurant menu is unavailable."}</p>
        <button className="primary-button" onClick={() => location.reload()}>
          Try again
        </button>
        <p className="hint">
          Make sure your Express API is running on port 3000.
        </p>
      </main>
    );
  }

  const tableLabelText = menu.table
    ? `Table ${menu.table.tableNumber}`
    : menu.tableInvalid
      ? "Invalid table QR"
      : "Dine-in menu";

  function selectCategory(
    categoryId: string,
    buttonEl: HTMLButtonElement | null,
  ) {
    setSelectedCategory(categoryId);
    buttonEl?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    });
  }

  return (
    <main className="restaurant-app">
      <div className="topbar-wrap">
        <header className="topbar">
          <a
            className="brand"
            href="#"
            aria-label={`${menu.restaurant.name} home`}
          >
            <span className="brand-mark">
              {menu.restaurant.name.charAt(0).toUpperCase()}
            </span>
            <span>
              {menu.restaurant.name}
              <span className="brand-accent">.</span>
            </span>
          </a>
          <span className="table-label">
            <span className="status-dot" />
            {tableLabelText}
          </span>
        </header>
      </div>

      {menu.tableInvalid && (
        <div className="customer-banner warning" role="alert">
          This table QR code is invalid or expired. You can browse the menu,
          please scan the current QR code on your table to place an order.
        </div>
      )}

      {activeOrder && (
        <section className="order-tracker" aria-live="polite">
          <div className="order-tracker-top">
            <div>
              <span className="eyebrow tracker-eyebrow">
                {liveConnected && <span className="live-pulse-dot" />}
                TABLE {activeOrder.tableNumber} · ORDER #
                {activeOrder.id.slice(-6).toUpperCase()}
                {liveConnected ? " · LIVE" : ""}
              </span>
              <h2>{ORDER_STATUS_LABELS[activeOrder.status]}</h2>
            </div>
            <div className="order-tracker-actions">
              <span
                className={`order-pill status-${activeOrder.status.toLowerCase()}`}
              >
                {activeOrder.status}
              </span>
              <button
                type="button"
                className="refresh-button"
                disabled={refreshingOrder}
                onClick={() => void refreshOrderStatus(activeOrder.id)}
              >
                {refreshingOrder ? "Checking..." : "↻ Refresh"}
              </button>
              <button
                type="button"
                className="refresh-button"
                onClick={dismissOrderTracker}
              >
                Hide
              </button>
            </div>
          </div>

          {activeOrder.status !== "CANCELLED" && (
            <div className="order-progress" aria-label="Order progress">
              {ORDER_STEPS.map((step, index) => {
                const currentStep = getOrderStepIndex(activeOrder.status);
                const stateClass =
                  index < currentStep
                    ? "done"
                    : index === currentStep
                      ? "current"
                      : "upcoming";
                return (
                  <div
                    key={step.key}
                    className={`order-progress-step ${stateClass}`}
                  >
                    <span className="order-step-dot" />
                    <span className="order-step-label">{step.label}</span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="order-tracker-items">
            {activeOrder.items.map((line, index) => (
              <span className="tracker-item-chip" key={`${line.itemName}-${index}`}>
                {line.quantity}× {line.itemName} ·{" "}
                {formatPrice(line.lineTotalMinor, currency)}
              </span>
            ))}
          </div>

          <div className="order-tracker-footer">
            <span>
              Payment: {activeOrder.paymentMethod} ({activeOrder.paymentStatus})
            </span>
            <div className="order-tracker-actions">
              {activeOrder.paymentMethod === "ONLINE" &&
                activeOrder.paymentStatus === "PENDING" &&
                activeOrder.checkoutUrl && (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() =>
                      window.location.assign(activeOrder.checkoutUrl!)
                    }
                  >
                    Complete payment
                  </button>
                )}
              <strong>
                Total: {formatPrice(activeOrder.totalMinor, currency)}
              </strong>
            </div>
          </div>
        </section>
      )}

      <section className="hero">
        <div className="hero-copy">
          <span className="hero-badge">
            <span className="hero-badge-dot" />
            FRESHLY PREPARED · TABLE ORDERING
          </span>
          <h1>
            Good food.
            <br />
            <span>Good mood.</span>
          </h1>
          <p>
            Discover house favorites, customize your table selection, and order
            effortlessly right from your seat.
          </p>
          <a className="hero-link" href="#menu">
            Explore the menu
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12l7 7 7-7" />
            </svg>
          </a>
        </div>

        <div className="hero-art" aria-hidden="true">
          <span className="art-circle art-circle-one" />
          <span className="art-circle art-circle-two" />
          <span className="plate">
            <span className="plate-food">🍲</span>
          </span>
          <span className="art-leaf">✦</span>
        </div>
      </section>

      <section className="menu-section" id="menu">
        <div className="section-heading">
          <div>
            <span className="eyebrow">MADE FOR YOUR APPETITE</span>
            <h2>
              Our menu<span>.</span>
            </h2>
            <p>Find something you&apos;ll love today.</p>
          </div>
          <span className="item-count">
            {visibleItems.length === allItems.length
              ? `${allItems.length} menu items`
              : `${visibleItems.length} of ${allItems.length} items`}
          </span>
        </div>

        <div className="menu-controls">
          <div className="category-list" aria-label="Filter menu categories">
            <button
              type="button"
              className={
                selectedCategory === "all" ? "category active" : "category"
              }
              onClick={(event) => selectCategory("all", event.currentTarget)}
            >
              All items
              <span className="category-count">{allItems.length}</span>
            </button>

            {menu.categories.map((category) => (
              <button
                type="button"
                key={category.id}
                className={
                  selectedCategory === category.id
                    ? "category active"
                    : "category"
                }
                onClick={(event) =>
                  selectCategory(category.id, event.currentTarget)
                }
              >
                {category.name}
                <span className="category-count">{category.items.length}</span>
              </button>
            ))}
          </div>

          <label className="menu-search">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search dishes..."
              aria-label="Search menu items"
            />
            {searchQuery && (
              <button
                type="button"
                className="menu-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </label>
        </div>

        {visibleItems.length === 0 ? (
          <div className="empty-state">
            <span aria-hidden="true">🍽️</span>
            <h3>No items match</h3>
            <p>
              {searchQuery
                ? "Try clearing your search or choosing another category."
                : "Try another category or check back later."}
            </p>
            {searchQuery && (
              <button
                type="button"
                className="refresh-button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedCategory("all");
                }}
              >
                Show all items
              </button>
            )}
          </div>
        ) : (
          <div className="food-grid" key={`${selectedCategory}-${searchQuery}`}>
            {visibleItems.map((item, index) => (
              <MenuItemCard
                key={item.id}
                item={item}
                index={index}
                quantity={cart[item.id] ?? 0}
                currency={currency}
                formatPrice={formatPrice}
                onChangeQuantity={changeQuantity}
                onSelect={setSelectedItem}
              />
            ))}
          </div>
        )}
      </section>

      {showScrollTop && (
        <button
          type="button"
          className={
            cartCount > 0 ? "scroll-top-btn with-cart" : "scroll-top-btn"
          }
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Back to top"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      )}

      {cartCount > 0 && (
        <aside className="cart-bar" aria-live="polite">
          <div className="cart-summary">
            <span className="cart-bag" aria-hidden="true">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                <path d="M3 6h18" />
                <path d="M16 10a4 4 0 0 1-8 0" />
              </svg>
            </span>
            <div>
              <strong key={cartCount} className="qty-pop">
                {cartCount} {cartCount === 1 ? "item" : "items"} selected
              </strong>
              <span>Ready to review</span>
            </div>
          </div>

          <div className="cart-total">
            <span>Subtotal</span>
            <strong>{formatPrice(cartTotal, currency)}</strong>
          </div>

          <button
            type="button"
            className="cart-cta-button"
            onClick={() => {
              setOrderMessage("");
              setShowCart(true);
            }}
          >
            View cart
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>
        </aside>
      )}

      {selectedItem && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedItem(null);
            }
          }}
        >
          <section
            className="food-modal dish-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dish-detail-title"
          >
            <div className="dish-detail-image">
              <DishImage
                imageUrl={selectedItem.imageUrl}
                alt={selectedItem.name}
                fallback={
                  <span className="food-placeholder" aria-hidden="true">
                    <svg
                      width="54"
                      height="54"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3 17h18" />
                      <path d="M5 17a7 7 0 0 1 14 0" />
                      <path d="M12 7V5" />
                      <path d="M10 5h4" />
                    </svg>
                  </span>
                }
              />
              <button
                type="button"
                className="modal-close dish-detail-close"
                onClick={() => setSelectedItem(null)}
                aria-label="Close dish details"
              >
                ×
              </button>
              {!selectedItem.isAvailable && (
                <span className="unavailable-label">Sold out</span>
              )}
            </div>

            <div className="dish-detail-body">
              <div className="dish-detail-top">
                {selectedItem.category?.name && (
                  <span className="eyebrow">{selectedItem.category.name}</span>
                )}
                <h2 id="dish-detail-title">{selectedItem.name}</h2>
                <strong className="dish-detail-price">
                  {formatPrice(selectedItem.priceMinor, currency)}
                </strong>
              </div>

              <p className="dish-detail-desc">
                {selectedItem.description ||
                  "Freshly prepared in-house with seasonal ingredients."}
              </p>

              <div className="dish-detail-actions">
                {selectedItem.isAvailable ? (
                  (cart[selectedItem.id] ?? 0) === 0 ? (
                    <button
                      type="button"
                      className="primary-button checkout-submit"
                      onClick={() => {
                        changeQuantity(selectedItem.id, 1);
                        setSelectedItem(null);
                      }}
                    >
                      Add to order ·{" "}
                      {formatPrice(selectedItem.priceMinor, currency)}
                    </button>
                  ) : (
                    <div className="dish-detail-qty-row">
                      <div className="quantity-control">
                        <button
                          type="button"
                          onClick={() => changeQuantity(selectedItem.id, -1)}
                          aria-label={`Remove one ${selectedItem.name}`}
                        >
                          −
                        </button>
                        <span
                          key={cart[selectedItem.id]}
                          className="qty-pop"
                        >
                          {cart[selectedItem.id]}
                        </span>
                        <button
                          type="button"
                          onClick={() => changeQuantity(selectedItem.id, 1)}
                          aria-label={`Add one ${selectedItem.name}`}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        className="primary-button dish-done-btn"
                        onClick={() => setSelectedItem(null)}
                      >
                        Done ·{" "}
                        {formatPrice(
                          selectedItem.priceMinor * cart[selectedItem.id],
                          currency,
                        )}
                      </button>
                    </div>
                  )
                ) : (
                  <p className="unavailable-text">
                    This dish is currently sold out.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {showCart && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !submitting) {
              setShowCart(false);
            }
          }}
        >
          <section
            className="food-modal checkout-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkout-title"
          >
            <div className="modal-heading">
              <div>
                <span className="eyebrow">YOUR SELECTION</span>
                <h2 id="checkout-title">Review your order</h2>
              </div>
              <div className="modal-heading-actions">
                {cartCount > 0 && (
                  <button
                    type="button"
                    className="clear-cart-btn"
                    disabled={submitting}
                    onClick={() => setCart({})}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className="modal-close"
                  onClick={() => setShowCart(false)}
                  disabled={submitting}
                  aria-label="Close cart"
                >
                  ×
                </button>
              </div>
            </div>
            {orderMessage && (
              <p className="admin-alert error" role="alert">
                {orderMessage}
              </p>
            )}
            {cartItems.length === 0 ? (
              <div className="checkout-empty">
                <p>Your cart is empty.</p>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => setShowCart(false)}
                >
                  Browse menu
                </button>
              </div>
            ) : (
              <>
                <div className="checkout-items">
                  {cartItems.map((item) => (
                    <div className="checkout-item" key={item.id}>
                      <div className="checkout-item-main">
                        <div className="checkout-item-thumb">
                          <DishImage
                            imageUrl={item.imageUrl}
                            alt={item.name}
                            loading="lazy"
                            fallback={<span aria-hidden="true">🍽️</span>}
                          />
                        </div>
                        <div className="checkout-item-text">
                          <strong>{item.name}</strong>
                          <span>
                            {formatPrice(item.priceMinor, currency)} each
                          </span>
                        </div>
                      </div>
                      <div className="quantity-control">
                        <button
                          type="button"
                          onClick={() => changeQuantity(item.id, -1)}
                          disabled={submitting}
                          aria-label={`Remove one ${item.name}`}
                        >
                          −
                        </button>
                        <span>{cart[item.id]}</span>
                        <button
                          type="button"
                          onClick={() => changeQuantity(item.id, 1)}
                          disabled={submitting}
                          aria-label={`Add one ${item.name}`}
                        >
                          +
                        </button>
                      </div>
                      <strong>
                        {formatPrice(item.priceMinor * cart[item.id], currency)}
                      </strong>
                    </div>
                  ))}
                </div>

            {onlineAvailable && (
              <div className="payment-method-group">
                <span className="payment-group-title">Payment method</span>
                <div className="payment-method-options">
                  <button
                    type="button"
                    className={
                      paymentMethod === "CASH"
                        ? "payment-option active"
                        : "payment-option"
                    }
                    disabled={submitting}
                    onClick={() => setPaymentMethod("CASH")}
                  >
                    <strong>Cash at table</strong>
                    <span>Pay your server</span>
                  </button>
                  <button
                    type="button"
                    className={
                      paymentMethod === "ONLINE"
                        ? "payment-option active"
                        : "payment-option"
                    }
                    disabled={submitting}
                    onClick={() => setPaymentMethod("ONLINE")}
                  >
                    <strong>
                      {onlineProvider === "CHAPA"
                        ? "Pay online (Chapa)"
                        : "Pay online (Test)"}
                    </strong>
                    <span>
                      {onlineProvider === "CHAPA"
                        ? "Telebirr, CBE, cards"
                        : "Local sandbox checkout"}
                    </span>
                  </button>
                </div>
              </div>
            )}

            <label className="checkout-label">
              Your name (optional)
              <input
                value={customerName}
                maxLength={80}
                onChange={(event) => setCustomerName(event.target.value)}
                placeholder="Name for the order"
              />
            </label>

            {paymentMethod === "ONLINE" && (
              <label className="checkout-label">
                Receipt email (optional)
                <input
                  type="email"
                  value={customerEmail}
                  maxLength={120}
                  onChange={(event) => setCustomerEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </label>
            )}

            <label className="checkout-label">
              Special instructions (optional)
              <textarea
                value={orderNote}
                maxLength={500}
                onChange={(event) => setOrderNote(event.target.value)}
                rows={2}
                placeholder="Allergies or other requests"
              />
            </label>
            <div className="checkout-total">
              <span>
                Total ·{" "}
                {paymentMethod === "ONLINE" ? "Online payment" : "Cash payment"}
              </span>
              <strong>{formatPrice(cartTotal, currency)}</strong>
            </div>
            {(!tableToken || menu.tableInvalid) && (
              <p className="admin-alert error">
                Please scan the QR code on your dining table before placing an
                order. The table could not be verified from this link.
              </p>
            )}
            <button
              className="primary-button checkout-submit"
              disabled={
                !tableToken ||
                Boolean(menu.tableInvalid) ||
                cartCount === 0 ||
                submitting
              }
              onClick={() => void submitOrder()}
            >
              {submitting
                ? paymentMethod === "ONLINE"
                  ? "Starting payment..."
                  : "Placing order..."
                : paymentMethod === "ONLINE"
                  ? `Continue to payment · ${formatPrice(cartTotal, currency)}`
                  : `Place order · ${formatPrice(cartTotal, currency)}`}
            </button>
              </>
            )}
          </section>
        </div>
      )}

      <footer className="footer">
        <a className="brand" href="#">
          <span className="brand-mark">
            {menu.restaurant.name.charAt(0).toUpperCase()}
          </span>
          <span>
            {menu.restaurant.name}
            <span className="brand-accent">.</span>
          </span>
        </a>
        <p>Good food, shared moments.</p>
        <span>
          © {new Date().getFullYear()} {menu.restaurant.name}
        </span>
      </footer>
    </main>
  );
}

export default CustomerMenu;
