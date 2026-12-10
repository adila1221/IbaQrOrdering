import { useState, type ReactNode } from "react";
import { resolveImageUrl } from "../services/api";

type DishImageProps = {
  imageUrl?: string | null;
  alt: string;
  loading?: "lazy" | "eager";
  fallback: ReactNode;
};

/**
 * Renders a dish photograph resolved against the configured API host and falls
 * back gracefully when the image URL is missing or fails to load.
 */
export default function DishImage({
  imageUrl,
  alt,
  loading,
  fallback,
}: DishImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = resolveImageUrl(imageUrl);

  if (!src || failedUrl === src) {
    return <>{fallback}</>;
  }

  return (
    <img
      key={src}
      src={src}
      alt={alt}
      loading={loading}
      onError={() => setFailedUrl(src)}
    />
  );
}
