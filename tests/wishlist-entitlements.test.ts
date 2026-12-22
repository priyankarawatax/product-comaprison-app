import assert from "node:assert/strict";
import test from "node:test";
import { defaultWishlistSettings } from "../app/wishlist/config";
import { effectiveWishlistSettings, getWishlistEntitlements, restrictWishlistSettingsUpdate } from "../app/wishlist/entitlements";
import { nextWishlistResetDate, wishlistMonthKey } from "../app/wishlist/usage.server";

test("Wishlist entitlement matrix matches Free, Growth, and Pro", () => {
  assert.deepEqual(getWishlistEntitlements("free"), { monthlySaveLimit: 10, guests: false, guestMerge: false, addToCart: false, advancedCustomization: false, analytics: false });
  assert.deepEqual(getWishlistEntitlements("growth"), { monthlySaveLimit: null, guests: true, guestMerge: true, addToCart: true, advancedCustomization: true, analytics: false });
  assert.equal(getWishlistEntitlements("pro").analytics, true);
});

test("Free storefront settings cannot expose paid Wishlist features", () => {
  const settings = structuredClone(defaultWishlistSettings);
  settings.general.allowGuests = true;
  settings.general.mergeAfterLogin = true;
  settings.page.showAddToCart = true;
  const safe = effectiveWishlistSettings(settings, "free");
  assert.equal(safe.general.allowGuests, false);
  assert.equal(safe.general.mergeAfterLogin, false);
  assert.equal(safe.page.showAddToCart, false);
});

test("Free settings updates preserve stored paid fields for a future upgrade", () => {
  const current = structuredClone(defaultWishlistSettings);
  current.button.iconSize = 31;
  const next = structuredClone(defaultWishlistSettings);
  next.button.iconSize = 48;
  next.button.type = "text";
  const saved = restrictWishlistSettingsUpdate(next, current, "free");
  assert.equal(saved.button.iconSize, 31);
  assert.equal(saved.button.type, "text");
});

test("Wishlist page colors remain configurable on the Free plan", () => {
  const current = structuredClone(defaultWishlistSettings);
  const next = structuredClone(defaultWishlistSettings);
  next.page.backgroundColor = "#FFFFFF";
  next.page.headingColor = "#111111";
  next.page.textColor = "#333333";
  next.page.accentColor = "#0055FF";
  next.page.buttonBackgroundColor = "#111111";
  next.page.buttonTextColor = "#FFFFFF";

  const saved = restrictWishlistSettingsUpdate(next, current, "free");
  const storefront = effectiveWishlistSettings(saved, "free");

  assert.equal(storefront.page.backgroundColor, "#FFFFFF");
  assert.equal(storefront.page.headingColor, "#111111");
  assert.equal(storefront.page.textColor, "#333333");
  assert.equal(storefront.page.accentColor, "#0055FF");
  assert.equal(storefront.page.buttonBackgroundColor, "#111111");
  assert.equal(storefront.page.buttonTextColor, "#FFFFFF");
});

test("Custom Wishlist page selection remains available on the Free plan", () => {
  const current = structuredClone(defaultWishlistSettings);
  const next = structuredClone(defaultWishlistSettings);
  next.page.source = "custom";
  next.page.customPageId = "gid://shopify/Page/123";
  next.page.customPageHandle = "saved-items";
  next.page.customPageTitle = "Saved items";

  const saved = restrictWishlistSettingsUpdate(next, current, "free");
  const storefront = effectiveWishlistSettings(saved, "free");

  assert.equal(storefront.page.source, "custom");
  assert.equal(storefront.page.customPageId, "gid://shopify/Page/123");
  assert.equal(storefront.page.customPageHandle, "saved-items");
});

test("Wishlist usage month follows the store timezone", () => {
  const instant = new Date("2026-11-30T20:00:00.000Z");
  assert.equal(wishlistMonthKey(instant, "Asia/Kolkata"), "2026-12");
  assert.equal(wishlistMonthKey(instant, "America/Los_Angeles"), "2026-11");
  assert.equal(nextWishlistResetDate(instant, "Asia/Kolkata"), "January 1, 2027");
});
