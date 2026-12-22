import assert from "node:assert/strict";
import test from "node:test";
import { defaultWishlistSettings, validateWishlistSettings } from "../app/wishlist/config";

test("Wishlist is disabled by default with safe storefront defaults", () => {
  assert.equal(defaultWishlistSettings.enabled, false);
  assert.equal(defaultWishlistSettings.page.layout, "grid");
  assert.equal(defaultWishlistSettings.page.source, "app");
  assert.equal(defaultWishlistSettings.page.customPageId, "");
  assert.equal(defaultWishlistSettings.page.backgroundColor, "#0C1229");
  assert.equal(defaultWishlistSettings.page.headingColor, "#FFFFFF");
  assert.equal(defaultWishlistSettings.page.accentColor, "#FBA92A");
  assert.equal(defaultWishlistSettings.page.buttonBackgroundColor, "#D9234E");
  assert.equal(defaultWishlistSettings.page.buttonTextColor, "#FFFFFF");
  assert.equal(validateWishlistSettings(structuredClone(defaultWishlistSettings)).data?.enabled, false);
});

test("Wishlist validation rejects unsafe colors, ranges, enums, and labels", () => {
  const color = structuredClone(defaultWishlistSettings); color.button.activeIconColor = "red<script>";
  assert.match(validateWishlistSettings(color).error || "", /Colors/);
  const pageColor = structuredClone(defaultWishlistSettings); pageColor.page.accentColor = "white";
  assert.match(validateWishlistSettings(pageColor).error || "", /Colors/);
  const customPage = structuredClone(defaultWishlistSettings); customPage.page.source = "custom"; customPage.page.customPageId = "gid://shopify/Page/123"; customPage.page.customPageHandle = "saved-items"; customPage.page.customPageTitle = "Saved items";
  assert.equal(validateWishlistSettings(customPage).data?.page.customPageHandle, "saved-items");
  customPage.page.customPageHandle = "../unsafe";
  assert.match(validateWishlistSettings(customPage).error || "", /valid Shopify page/);
  const size = structuredClone(defaultWishlistSettings); size.button.iconSize = 100;
  assert.match(validateWishlistSettings(size).error || "", /sizing/);
  const layout = structuredClone(defaultWishlistSettings); (layout.page as { layout: string }).layout = "html";
  assert.match(validateWishlistSettings(layout).error || "", /page settings/);
  const label = structuredClone(defaultWishlistSettings); label.text.addToCart = "";
  assert.match(validateWishlistSettings(label).error || "", /Text labels/);
});
