import assert from "node:assert/strict";
import test from "node:test";
import { parseWishlistJson } from "../app/wishlist/metafield.server";

test("parseWishlistJson reads the versioned customer metafield payload", () => {
  assert.deepEqual(
    parseWishlistJson({
      version: 1,
      items: [
        { productId: "123", variantId: "456", addedAt: "2026-12-01T08:00:00.000Z" },
        { productId: "789", variantId: null, addedAt: "2026-12-01T09:00:00.000Z" },
      ],
    }),
    [
      { productId: "123", variantId: "456", addedAt: "2026-12-01T08:00:00.000Z" },
      { productId: "789", variantId: null, addedAt: "2026-12-01T09:00:00.000Z" },
    ],
  );
});

test("parseWishlistJson rejects malformed IDs and duplicate products", () => {
  const items = parseWishlistJson({
    items: [
      { productId: "123", variantId: null, addedAt: "invalid" },
      { productId: "123", variantId: "999", addedAt: "2026-12-01T09:00:00.000Z" },
      { productId: "not-an-id", variantId: null },
      { productId: "456", variantId: "bad" },
    ],
  });
  assert.deepEqual(items, [
    { productId: "123", variantId: null, addedAt: "1970-01-01T00:00:00.000Z" },
  ]);
});
