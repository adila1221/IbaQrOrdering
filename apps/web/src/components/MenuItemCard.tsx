import DishImage from "./DishImage";
import type { MenuItem } from "../services/api";

type MenuItemCardProps = {
  item: MenuItem;
  quantity: number;
  index: number;
  currency: string;
  formatPrice: (priceMinor: number, currency?: string) => string;
  onChangeQuantity: (itemId: string, amount: number) => void;
  onSelect?: (item: MenuItem) => void;
};

export default function MenuItemCard({
  item,
  quantity,
  index,
  currency,
  formatPrice,
  onChangeQuantity,
  onSelect,
}: MenuItemCardProps) {
  const cardClasses = [
    "food-card",
    quantity > 0 ? "in-cart" : "",
    !item.isAvailable ? "is-unavailable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const revealDelay = `${Math.min(index * 35, 210)}ms`;

  return (
    <article
      className={cardClasses}
      style={{ animationDelay: revealDelay }}
    >
      <div
        className={onSelect ? "food-image is-clickable" : "food-image"}
        onClick={onSelect ? () => onSelect(item) : undefined}
        role={onSelect ? "button" : undefined}
        tabIndex={onSelect ? 0 : undefined}
        onKeyDown={
          onSelect
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(item);
                }
              }
            : undefined
        }
        aria-label={onSelect ? `View details for ${item.name}` : undefined}
      >
        <DishImage
          imageUrl={item.imageUrl}
          alt={item.name}
          loading="lazy"
          fallback={
            <span className="food-placeholder" aria-hidden="true">
              <svg
                width="44"
                height="44"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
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
        {!item.isAvailable && (
          <span className="unavailable-label">Sold out</span>
        )}
        {item.isAvailable && quantity > 0 && (
          <span className="in-cart-badge">{quantity} in cart</span>
        )}
      </div>

      <div className="food-info">
        <div className="food-header">
          <h3
            className={onSelect ? "is-clickable" : undefined}
            onClick={onSelect ? () => onSelect(item) : undefined}
          >
            {item.name}
          </h3>
        </div>
        <p className="food-description">
          {item.description ||
            "Freshly prepared in-house with seasonal ingredients."}
        </p>

        <div className="food-footer">
          <strong>{formatPrice(item.priceMinor, currency)}</strong>

          {item.isAvailable ? (
            quantity === 0 ? (
              <button
                type="button"
                className="add-button"
                onClick={() => onChangeQuantity(item.id, 1)}
                aria-label={`Add ${item.name} to cart`}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                Add
              </button>
            ) : (
              <div className="quantity-control">
                <button
                  type="button"
                  onClick={() => onChangeQuantity(item.id, -1)}
                  aria-label={`Remove one ${item.name}`}
                >
                  −
                </button>
                <span key={quantity} className="qty-pop">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => onChangeQuantity(item.id, 1)}
                  aria-label={`Add one ${item.name}`}
                >
                  +
                </button>
              </div>
            )
          ) : (
            <span className="unavailable-text">Unavailable</span>
          )}
        </div>
      </div>
    </article>
  );
}
