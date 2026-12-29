/* eslint-env node */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const source = (name) => readFileSync(new URL(`../extensions/product-compare/assets/pickwise-wishlist${name}.js`, import.meta.url), "utf8");
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const config = (customer = true) => ({ enabled: true, customerAuthenticated: customer, general: { allowCustomers: true, allowGuests: false, mergeAfterLogin: false }, page: {}, text: {} });
const setup = (t, customer = "1", page = "") => {
  const dom = new JSDOM(`<!doctype html><body><header><div class="header__icons"><a href="/account">Account</a></div></header>${page}<div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-items-url="/wishlist/items" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="${customer}" data-shop-root="/"></div></body>`, { url: "https://example.com/apps/product-comparison/wishlist", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  return dom.window;
};

test("header appears after settings without waiting for customer items; no duplicate initial product fetch", async (t) => {
  const window = setup(t, "1", '<main data-pickwise-wishlist-page><div class="pickwise-wishlist-page-mount"></div></main>');
  const settings = deferred(), items = deferred(), products = deferred(), cart = deferred();
  const calls = [];
  const data = { "/wishlist/settings": settings, "/wishlist/items": items, "/wishlist/products": products, "/cart.js": cart };
  window.fetch = (url) => {
    const path = new URL(url, window.location.href).pathname;
    calls.push(path);
    assert.ok(data[path], `unexpected request: ${path}`);
    return data[path].promise.then((body) => ({ ok: true, json: async () => body }));
  };
  for (const name of ["", "-header", "-page"]) window.eval(source(name));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  assert.deepEqual(calls.slice().sort(), ["/wishlist/items", "/wishlist/settings"]);
  settings.resolve(config());
  await tick();
  const nav = window.document.querySelector("[data-pickwise-wishlist-nav]");
  assert.ok(nav, "header must not wait for saved items");
  assert.equal(nav.querySelector("[data-pickwise-wishlist-count]").hidden, true);
  items.resolve({ items: [{ productId: "123" }] });
  await tick();
  assert.equal(nav.querySelector("[data-pickwise-wishlist-count]").textContent, "1");
  assert.equal(nav.querySelector("[data-pickwise-wishlist-count]").hidden, false);
  assert.equal(calls.filter((path) => path === "/wishlist/products").length, 1);
  assert.ok(calls.includes("/cart.js"), "cart starts before product response finishes");
  products.resolve({ products: [] }); cart.resolve({ items: [] });
  await tick();
});

test("guest restrictions still hide navigation and avoid customer requests", async (t) => {
  const window = setup(t, "0");
  const calls = [];
  let ready = false;
  window.document.addEventListener("pickwise-wishlist:runtime-ready", () => { ready = true; });
  window.fetch = async (url) => { calls.push(url); return { ok: true, json: async () => config(false) }; };
  window.eval(source("-header")); window.eval(source(""));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  assert.equal(ready, true);
  assert.deepEqual(calls, ["/wishlist/settings"]);
  assert.equal(window.document.querySelector("[data-pickwise-wishlist-nav]"), null);
});

test("customer wishlist retains guest merge before publishing saved items", async (t) => {
  const window = setup(t);
  window.localStorage.setItem("pickwise_wishlist_v1_test.myshopify.com", JSON.stringify([{ productId: "456" }]));
  let state;
  window.document.addEventListener("pickwise-wishlist:runtime-ready", (event) => { state = event.detail.state; });
  window.fetch = async (url, options) => ({ ok: true, json: async () => {
    if (url.endsWith("settings")) return { ...config(), general: { ...config().general, mergeAfterLogin: true } };
    if (url.endsWith("merge")) {
      assert.deepEqual(JSON.parse(options.body).items, [{ productId: "456" }]);
      return { items: [{ productId: "123" }, { productId: "456" }] };
    }
    return { items: [{ productId: "123" }] };
  } });
  window.eval(source(""));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  assert.deepEqual([...state.items.keys()], ["123", "456"]);
  assert.equal(window.localStorage.getItem("pickwise_wishlist_v1_test.myshopify.com"), null);
});

test("custom grid starts product and cart requests together", async (t) => {
  const window = setup(t, "0", '<div data-pickwise-wishlist-custom-renderer><div data-pickwise-wishlist-custom-list></div><template data-pickwise-wishlist-card-template><article data-pickwise-card></article></template></div>');
  const products = deferred();
  let cartRequested = false;
  window.fetch = async () => { cartRequested = true; return { ok: true, json: async () => ({ items: [] }) }; };
  window.eval(source("-template"));
  const state = { root: window.document.querySelector("[data-pickwise-wishlist]"), items: new Map([["123", {}]]), settings: config() };
  window.document.dispatchEvent(new window.CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state, endpoint: () => "/wishlist/settings", request: () => products.promise } }));
  assert.equal(cartRequested, true, "cart must not wait for product response");
  products.resolve({ products: [] });
  await tick();
});

for (const renderer of ["app", "custom"]) {
  test(`${renderer} products render before cart responds and update cart state without replacing cards`, async (t) => {
    const markup = renderer === "app"
      ? '<main data-pickwise-wishlist-page><div class="pickwise-wishlist-page-mount"></div></main>'
      : '<div data-pickwise-wishlist-custom-renderer><div data-pickwise-wishlist-custom-list></div><template data-pickwise-wishlist-card-template><article data-pickwise-card><img data-pickwise-field="image"><span data-pickwise-field="title"></span><button data-pickwise-action="add-to-cart"></button></article></template></div>';
    const window = setup(t, "0", markup);
    const cart = deferred();
    window.fetch = () => cart.promise.then((body) => ({ ok: true, json: async () => body }));
    const product = { id: "123", title: "Fast product", image: "/image.jpg", price: "2625.00 INR", currencyCode: "INR", variantId: "456", variants: [{ id: "456", available: true }] };
    const settings = { ...config(false), page: { showTitle: true, showImage: true, showAddToCart: true, productsPerRow: 4 }, text: { addToCart: "Add to cart" } };
    const state = { root: window.document.querySelector("[data-pickwise-wishlist]"), items: new Map([["123", {}]]), settings };
    window.eval(source(renderer === "app" ? "-page" : "-template"));
    window.document.dispatchEvent(new window.CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state, key: String, endpoint: () => "/wishlist/settings", request: async () => ({ products: [product] }) } }));
    await tick();
    const card = window.document.querySelector(renderer === "app" ? ".pickwise-wishlist-card" : "[data-pickwise-card]");
    assert.ok(card, "card must render while cart is still pending");
    const button = card.querySelector("button");
    assert.equal(button.disabled, true, "wait for cart state before allowing another add");
    assert.equal(card.querySelector("img").loading, "eager");
    cart.resolve({ items: [{ variant_id: "456" }] });
    await tick();
    assert.equal(button.textContent, "Added to cart");
    assert.equal(button.disabled, true);
    assert.equal(card.isConnected, true, "cart update must not rebuild the product row");
  });
}

test("recent public products render from cache while fresh prices revalidate; currency stays isolated", async (t) => {
  const window = setup(t, "0");
  window.Shopify = { currency: { active: "INR" }, country: "IN" };
  let runtime, productCalls = 0, updates = 0;
  const fresh = deferred();
  window.document.addEventListener("pickwise-wishlist:runtime-ready", (event) => { runtime = event.detail; });
  window.document.addEventListener("pickwise-wishlist:products-updated", () => { updates += 1; });
  window.fetch = async (url) => {
    if (String(url).includes("settings")) return { ok: true, json: async () => config(false) };
    productCalls += 1;
    if (productCalls === 2) return fresh.promise.then((payload) => ({ ok: true, json: async () => payload }));
    return { ok: true, json: async () => ({ products: [{ id: "123", price: "2625.00 INR" }] }) };
  };
  window.eval(source(""));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  const url = "https://example.com/wishlist/products?ids=123";
  await runtime.request(url);
  const cached = await runtime.request(url);
  assert.equal(cached.products[0].price, "2625.00 INR");
  assert.equal(productCalls, 2, "cached response must still refresh prices in the background");
  fresh.resolve({ products: [{ id: "123", price: "1999.00 INR" }] });
  await tick();
  assert.equal(updates, 1);
  const entries = Object.keys(window.sessionStorage).map((key) => JSON.parse(window.sessionStorage.getItem(key)));
  assert.equal(entries[0].payload.products[0].price, "1999.00 INR");
  window.Shopify.currency.active = "USD";
  await runtime.request(url);
  assert.equal(productCalls, 3, "new currency must not reuse another currency's cached products");
});

test("hovering header preloads first wishlist product page", async (t) => {
  const window = setup(t);
  let prefetched;
  window.eval(source("-header"));
  const root = window.document.querySelector("[data-pickwise-wishlist]");
  root.dataset.pageUrl = "/apps/product-comparison/wishlist";
  const state = { root, ready: true, items: new Map([["123", {}]]), settings: config() };
  window.document.dispatchEvent(new window.CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state, request: async (url) => { prefetched = url; return { products: [] }; } } }));
  window.document.querySelector("[data-pickwise-wishlist-nav]").dispatchEvent(new window.Event("pointerenter"));
  assert.equal(new URL(prefetched).searchParams.get("ids"), "123");
});

test("background revalidation replaces cached price in the visible app listing", async (t) => {
  const window = setup(t, "0", '<main data-pickwise-wishlist-page><div class="pickwise-wishlist-page-mount"></div></main>');
  window.localStorage.setItem("pickwise_wishlist_v1_test.myshopify.com", JSON.stringify([{ productId: "123" }]));
  const fresh = deferred();
  let productCalls = 0;
  const product = { id: "123", title: "Product", price: "2625.00 INR", currencyCode: "INR", variants: [] };
  window.fetch = async (url) => {
    const path = new URL(url, window.location.href).pathname;
    if (path.endsWith("settings")) return { ok: true, json: async () => ({ ...config(false), general: { ...config(false).general, allowGuests: true }, page: { showPrice: true } }) };
    if (path.endsWith("cart.js")) return { ok: true, json: async () => ({ items: [] }) };
    productCalls += 1;
    if (productCalls === 2) return fresh.promise.then((body) => ({ ok: true, json: async () => body }));
    return { ok: true, json: async () => ({ products: [product] }) };
  };
  window.eval(source("-page")); window.eval(source(""));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  const price = () => window.document.querySelector(".pickwise-wishlist-card > p")?.textContent;
  assert.ok(price()?.includes("2,625"));
  window.document.dispatchEvent(new window.CustomEvent("pickwise-wishlist:refresh"));
  await tick();
  assert.ok(price()?.includes("2,625"), "cached card remains visible while refresh is pending");
  fresh.resolve({ products: [{ ...product, price: "1999.00 INR" }] });
  await tick(); await tick();
  assert.ok(price()?.includes("1,999"), "fresh price must replace cached price automatically");
});
