/* eslint-env node */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const runtimeSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist.js", import.meta.url), "utf8");
const uiSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-ui.js", import.meta.url), "utf8");
const pageSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-page.js", import.meta.url), "utf8");
const cssSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist.css", import.meta.url), "utf8");
const headerBlockSource = readFileSync(new URL("../extensions/product-compare/blocks/wishlist-header-button.liquid", import.meta.url), "utf8");
const headerSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-header.js", import.meta.url), "utf8");
const productBlockSource = readFileSync(new URL("../extensions/product-compare/blocks/wishlist-product-button.liquid", import.meta.url), "utf8");
const wishlistPageBlockSource = readFileSync(new URL("../extensions/product-compare/blocks/wishlist-page.liquid", import.meta.url), "utf8");

const waitFor = async (condition) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const value = condition();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return null;
};

test("wishlist page and collection cards use the same heart shape", () => {
  const collectionHeart = uiSource.match(/<path d="([^"]+)"/)?.[1];
  const wishlistHeart = pageSource.match(/<path d="([^"]+)"/)?.[1];
  assert.ok(collectionHeart);
  assert.equal(wishlistHeart, collectionHeart);
});

test("wishlist icon uses the configured border radius and a 17px page heart", () => {
  assert.match(cssSource, /\.pickwise-wishlist-button--icon-only\{[^}]*border-radius:var\(--pwl-radius,8px\)/);
  assert.match(pageSource, /setProperty\("--pwl-radius", `\$\{button\.borderRadius\}px`\)/);
  assert.match(pageSource, /setProperty\("--pwl-heart-size", "17px"\)/);
});

test("wishlist header block links directly to the app-proxy page without a page picker", () => {
  assert.match(headerBlockSource, /href="\{\{ routes\.root_url \}\}apps\/product-comparison\/wishlist"/);
  assert.doesNotMatch(headerBlockSource, /"type":"page"/);
});

test("only the wishlist link is available in header section groups", () => {
  assert.doesNotMatch(headerBlockSource, /"disabled_on"/);
  assert.match(productBlockSource, /"disabled_on":\{"groups":\["header"\]\}/);
  assert.match(wishlistPageBlockSource, /"disabled_on":\{"groups":\["header"\]\}/);
});

test("wishlist header icon is placed between search and account with an SVG heart and count badge", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-pickwise-wishlist data-shop-root="/" data-page-url="/apps/product-comparison/wishlist"></div>
    <header><div class="hdr-icons"><a class="search" href="/search">Search</a><a class="account" href="/account">Account</a><a class="cart" href="/cart">Cart</a></div></header>
  </body>`, { url: "https://example.com", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.eval(headerSource);
  const state = {
    ready: true,
    settings: { enabled: true, general: { allowCustomers: true, allowGuests: true } },
    root: dom.window.document.querySelector("[data-pickwise-wishlist]"),
    items: new Map([["1", {}], ["2", {}]]),
  };
  dom.window.document.dispatchEvent(new dom.window.CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state } }));
  const icons = [...dom.window.document.querySelector(".hdr-icons").children];
  const wishlist = dom.window.document.querySelector(".pickwise-wishlist-header-link");
  assert.deepEqual(icons.map((icon) => icon.classList.contains("pickwise-wishlist-header-link") ? "wishlist" : icon.className), ["search", "wishlist", "account", "cart"]);
  assert.ok(wishlist.querySelector("svg path"));
  assert.equal(wishlist.querySelector("[data-pickwise-wishlist-count]").textContent, "2");
});

test("wishlist header icon matches the reference dimensions and badge color", () => {
  assert.match(cssSource, /\.pickwise-wishlist-header-link\{[^}]*width:46px!important;[^}]*height:46px!important/);
  assert.match(cssSource, /\.pickwise-wishlist-header-heart\{[^}]*width:22px;[^}]*height:22px/);
  assert.match(cssSource, /\.pickwise-wishlist-header-count\{[^}]*width:18px!important;[^}]*height:18px!important;[^}]*background:#d9234e!important/);
});

test("text wishlist button is placed outside the collection card image area", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0"></div>
    <ul class="product-grid"><li class="grid__item"><div class="card-wrapper"><div class="card"><div class="card__inner"><a href="/products/test-product">Product image</a></div><div class="card__content">Product title</div></div></div></li></ul>
  </body>`, { url: "https://example.com/collections/all", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  const settings = {
    enabled: true,
    general: { showOnProductCards: true, showOnProductPages: true, allowGuests: true, allowCustomers: true, mergeAfterLogin: false, floatingWishlist: false },
    button: { type: "text", iconStyle: "outline", defaultIconColor: "#fff", activeIconColor: "#fff", iconBackgroundColor: "#f00", backgroundColor: "#fff", borderColor: "#000", borderRadius: 0, padding: 10, iconSize: 20 },
    text: { addToWishlist: "Add to Wishlist", addedToWishlist: "Added", removeFromWishlist: "Remove from Wishlist", removedSuccessfully: "Removed", addedSuccessfully: "Added" },
  };
  dom.window.fetch = async (url) => {
    const path = String(url);
    const body = path.includes("/settings") ? settings : path.includes("/session") ? { authenticated: false, customerWishlistAllowed: false } : { products: [{ id: "123", handle: "test-product", variantId: "456" }] };
    return { ok: true, json: async () => body };
  };
  dom.window.eval(runtimeSource);
  dom.window.eval(uiSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  const button = await waitFor(() => dom.window.document.querySelector(".pickwise-wishlist-card-below-image .pickwise-wishlist-button"));
  assert.ok(button);
  assert.equal(button.textContent, "Add to Wishlist");
  assert.equal(button.closest(".card__inner"), null);
  assert.equal(button.closest(".grid__item") !== null, true);
  await waitFor(() => button.closest("[data-pickwise-wishlist-product]")?.dataset.productId === "123");
  button.click();
  await waitFor(() => button.getAttribute("aria-pressed") === "true");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(button.textContent, "Remove from Wishlist");
  assert.equal(JSON.parse(dom.window.localStorage.getItem("pickwise_wishlist_v1_test.myshopify.com"))[0].productId, "123");
});

test("saved wishlist state is restored on collection page refresh", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0"></div>
    <ul class="product-grid"><li class="grid__item"><div class="card-wrapper"><div class="card"><div class="card__inner"><a href="/products/test-product">Product image</a></div></div></div></li></ul>
  </body>`, { url: "https://example.com/collections/all", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.localStorage.setItem("pickwise_wishlist_v1_test.myshopify.com", JSON.stringify([{ productId: "123", variantId: "456" }]));
  const settings = {
    enabled: true,
    general: { showOnProductCards: true, showOnProductPages: true, allowGuests: true, allowCustomers: true, mergeAfterLogin: false, floatingWishlist: false },
    button: { type: "text", iconStyle: "outline", defaultIconColor: "#fff", activeIconColor: "#fff", iconBackgroundColor: "#f00", backgroundColor: "#fff", borderColor: "#000", borderRadius: 0, padding: 10, iconSize: 20 },
    text: { addToWishlist: "Add to Wishlist", addedToWishlist: "Added", removeFromWishlist: "Remove from Wishlist", removedSuccessfully: "Removed", addedSuccessfully: "Added" },
  };
  dom.window.fetch = async (url) => {
    const path = String(url);
    const body = path.includes("/settings") ? settings : path.includes("/session") ? { authenticated: false, customerWishlistAllowed: false } : { products: [{ id: "123", handle: "test-product", variantId: "456" }] };
    return { ok: true, json: async () => body };
  };
  dom.window.eval(runtimeSource);
  dom.window.eval(uiSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  const button = await waitFor(() => {
    const candidate = dom.window.document.querySelector(".pickwise-wishlist-card-below-image .pickwise-wishlist-button");
    return candidate?.getAttribute("aria-pressed") === "true" && candidate.textContent === "Remove from Wishlist" ? candidate : null;
  });
  assert.ok(button);
});
