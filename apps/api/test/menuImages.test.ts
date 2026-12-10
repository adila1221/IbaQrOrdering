import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_IMAGE_URL_LENGTH,
  detectMenuImageMimeType,
  parseMenuImageUrl,
} from "../src/menuImages.js";

test("detectMenuImageMimeType recognizes JPEG, PNG, GIF, and WebP magic bytes", () => {
  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  ]);
  const png = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00", "binary");
  const webp = Buffer.concat([
    Buffer.from("RIFF", "ascii"),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from("WEBP", "ascii"),
    Buffer.from("VP8 ", "ascii"),
  ]);

  assert.equal(detectMenuImageMimeType(jpeg), "image/jpeg");
  assert.equal(detectMenuImageMimeType(png), "image/png");
  assert.equal(detectMenuImageMimeType(gif), "image/gif");
  assert.equal(detectMenuImageMimeType(webp), "image/webp");
});

test("detectMenuImageMimeType rejects non-image payloads and SVG XSS attempts", () => {
  assert.equal(detectMenuImageMimeType(Buffer.alloc(0)), null);
  assert.equal(detectMenuImageMimeType(Buffer.from("tiny")), null);
  assert.equal(
    detectMenuImageMimeType(
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'),
    ),
    null,
  );
  assert.equal(
    detectMenuImageMimeType(Buffer.from("not an actual image file payload")),
    null,
  );
});

test("parseMenuImageUrl enforces required images and safe schemes", () => {
  assert.equal(parseMenuImageUrl(undefined, { required: true }).ok, false);
  assert.equal(parseMenuImageUrl(null, { required: true }).ok, false);
  assert.equal(parseMenuImageUrl("   ", { required: true }).ok, false);
  assert.deepEqual(parseMenuImageUrl(null, { required: false }), {
    ok: true,
    value: null,
  });

  assert.deepEqual(
    parseMenuImageUrl(" /images/menu/doro-wat.jpg ", { required: true }),
    { ok: true, value: "/images/menu/doro-wat.jpg" },
  );
  assert.deepEqual(
    parseMenuImageUrl("https://example.com/food.jpg", { required: true }),
    { ok: true, value: "https://example.com/food.jpg" },
  );

  assert.equal(
    parseMenuImageUrl("//evil.example.com/food.jpg", { required: true }).ok,
    false,
  );
  assert.equal(
    parseMenuImageUrl("javascript:alert(1)", { required: true }).ok,
    false,
  );
  assert.equal(
    parseMenuImageUrl("data:image/png;base64,AAAA", { required: true }).ok,
    false,
  );
  assert.equal(
    parseMenuImageUrl(`https://example.com/${"a".repeat(MAX_IMAGE_URL_LENGTH)}`, {
      required: true,
    }).ok,
    false,
  );
});
