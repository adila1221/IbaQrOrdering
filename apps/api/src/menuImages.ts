export const MAX_MENU_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_IMAGE_URL_LENGTH = 2048;

export const ALLOWED_MENU_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export type AllowedMenuImageType = (typeof ALLOWED_MENU_IMAGE_TYPES)[number];

/**
 * Inspects file magic bytes to verify the upload is an actual JPEG, PNG, WebP,
 * or GIF image rather than trusting client-supplied MIME headers.
 */
export function detectMenuImageMimeType(
  buffer: Buffer,
): AllowedMenuImageType | null {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // GIF: GIF87a or GIF89a
  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Validates and normalizes a menu item image URL, allowing root-relative paths
 * or `http:` / `https:` URLs while rejecting unsafe schemes and blank values
 * when required.
 */
export function parseMenuImageUrl(
  raw: unknown,
  options: { required?: boolean } = {},
): { ok: true; value: string | null } | { ok: false; error: string } {
  const required = options.required ?? false;

  if (raw === undefined || raw === null) {
    return required
      ? { ok: false, error: "A food picture is required" }
      : { ok: true, value: null };
  }

  if (typeof raw !== "string") {
    return { ok: false, error: "Invalid imageUrl" };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return required
      ? { ok: false, error: "A food picture is required" }
      : { ok: true, value: null };
  }

  if (trimmed.length > MAX_IMAGE_URL_LENGTH) {
    return {
      ok: false,
      error: `imageUrl must not exceed ${MAX_IMAGE_URL_LENGTH} characters`,
    };
  }

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return { ok: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return { ok: true, value: trimmed };
    }
  } catch {
    // Fall through to validation error.
  }

  return {
    ok: false,
    error: "imageUrl must be an http(s) URL or root-relative path",
  };
}
