import { useState } from "react";
import { useNavigate } from "react-router-dom";
import "../App.css";
import { formatPrice, requestJson, type CustomerOrder } from "../services/api";

function SandboxCheckout() {
  const navigate = useNavigate();
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const orderId = params.get("orderId") || "";
  const paymentReference = params.get("ref") || "";
  const slug = params.get("slug") || "iba";
  const tableToken = params.get("table") || "";
  const amountMinor = Number(params.get("amountMinor") || "0");
  const currency = params.get("currency") || "ETB";

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const returnBase =
    slug === "iba" ? "/" : `/r/${encodeURIComponent(slug)}`;
  const returnUrl = `${returnBase}?${new URLSearchParams({
    ...(tableToken ? { table: tableToken } : {}),
    ...(orderId ? { orderId } : {}),
  }).toString()}`;

  async function completePayment(outcome: "PAID" | "FAILED") {
    setSubmitting(true);
    setError("");
    try {
      await requestJson<{ order: CustomerOrder }>(
        `/api/public/restaurants/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}/sandbox-complete`,
        {
          method: "POST",
          body: JSON.stringify({
            tableToken,
            paymentReference,
            outcome,
          }),
        },
      );
      navigate(returnUrl, { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not complete test payment.",
      );
      setSubmitting(false);
    }
  }

  return (
    <main className="admin-login-page">
      <section className="admin-login-panel sandbox-panel">
        <p className="admin-eyebrow">LOCAL TEST CHECKOUT (SANDBOX)</p>
        <h1>Online Payment</h1>
        <p className="admin-subtitle">
          No Chapa secret key is configured in this environment, so this sandbox
          simulator lets you test the online payment flow end-to-end.
        </p>

        <div className="sandbox-summary">
          <div>
            <span>Order</span>
            <strong>#{orderId.slice(-6).toUpperCase() || "—"}</strong>
          </div>
          <div>
            <span>Reference</span>
            <code>{paymentReference || "—"}</code>
          </div>
          <div>
            <span>Amount due</span>
            <strong>
              {Number.isFinite(amountMinor) && amountMinor > 0
                ? formatPrice(amountMinor, currency)
                : "—"}
            </strong>
          </div>
        </div>

        {error && <div className="admin-alert error">{error}</div>}

        <div className="sandbox-actions">
          <button
            type="button"
            className="admin-primary-button"
            disabled={submitting || !orderId || !paymentReference || !tableToken}
            onClick={() => void completePayment("PAID")}
          >
            {submitting ? "Processing..." : "Simulate Payment Success"}
          </button>
          <button
            type="button"
            className="delete-action sandbox-decline"
            disabled={submitting || !orderId || !paymentReference || !tableToken}
            onClick={() => void completePayment("FAILED")}
          >
            Simulate Payment Failed
          </button>
          <button
            type="button"
            className="cancel-button"
            disabled={submitting}
            onClick={() => navigate(returnUrl, { replace: true })}
          >
            Back to menu
          </button>
        </div>
      </section>
    </main>
  );
}

export default SandboxCheckout;
