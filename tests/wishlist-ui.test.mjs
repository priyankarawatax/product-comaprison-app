/* eslint-env node */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const runtimeSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist.js", import.meta.url), "utf8");
const uiSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-ui.js", import.meta.url), "utf8");
const pageSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-page.js", import.meta.url), "utf8");
const templateSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-template.js", import.meta.url), "utf8");
const cssSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist.css", import.meta.url), "utf8");
const normalizedCssSource = cssSource.replace(/\s*([{}:;,])\s*/g, "$1").replace(/\n\s*/g, " ").replace(/\s*!important/g, "!important").replace(/;}/g, "}").replace(/\[aria-pressed="true"\]/g, "[aria-pressed=true]").replace(/(?<!\d)0\./g, ".");
const headerBlockUrl = new URL("../extensions/product-compare/blocks/wishlist-header-button.liquid", import.meta.url);
const headerSource = readFileSync(new URL("../extensions/product-compare/assets/pickwise-wishlist-header.js", import.meta.url), "utf8");
const productBlockSource = readFileSync(new URL("../extensions/product-compare/blocks/wishlist-product-button.liquid", import.meta.url), "utf8");
const wishlistPageBlockUrl = new URL("../extensions/product-compare/blocks/wishlist-page.liquid", import.meta.url);
const rendererBlockSource = readFileSync(new URL("../extensions/product-compare/blocks/wishlist-products-renderer.liquid", import.meta.url), "utf8");
const adminSource = readFileSync(new URL("../app/routes/app.wishlist.tsx", import.meta.url), "utf8");

const waitFor = async (condition) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const value = condition();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return null;
};

for (const renderer of ["app", "custom"]) {
  for (const amount of ["1499.00", "1499.95", "0.00"]) {
    test(`${renderer} Wishlist formats decimal price ${amount} without a theme helper multiplying it`, async (t) => {
      const markup = renderer === "app"
        ? '<main data-pickwise-wishlist-page><div class="pickwise-wishlist-page-mount"></div></main>'
        : '<div data-pickwise-wishlist-custom-renderer><p data-pickwise-wishlist-loading></p><div data-pickwise-wishlist-empty hidden></div><ul data-pickwise-wishlist-custom-list></ul><template data-pickwise-wishlist-card-template><li data-pickwise-card><span data-pickwise-field="price"></span><s data-pickwise-field="compare-price"></s></li></template></div>';
      const dom = new JSDOM(`<!doctype html><html lang="en-US"><body><div id="runtime" data-shop-root="/"></div>${markup}</body></html>`, { url: "https://example.com/apps/product-comparison/wishlist", runScripts: "outside-only" });
      t.after(() => dom.window.close());
      let themeCalls = 0;
      dom.window.Shopify = { currency: { active: "INR" }, money_format: "${{amount}}", formatMoney: (value) => { themeCalls += 1; return `$${Number(value).toFixed(2)}`; } };
      dom.window.fetch = async () => ({ ok: true, json: async () => ({ items: [] }) });
      const product = { id: "123", title: "Wishlist product", url: "/products/test", price: `${amount} USD`, currencyCode: "USD", compareAtPrice: "1999.50", variants: [] };
      const state = { root: dom.window.document.querySelector("#runtime"), items: new Map([["123", {}]]), settings: { enabled: true, page: { showTitle: true, showPrice: true, productsPerRow: 4 }, text: { myWishlist: "My Wishlist" } } };
      dom.window.eval(renderer === "app" ? pageSource : templateSource);
      dom.window.document.dispatchEvent(new dom.window.CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state, key: String, endpoint: () => "/apps/product-comparison/wishlist/settings", request: async () => ({ products: [product] }) } }));
      const selector = renderer === "app" ? ".pickwise-wishlist-card > p" : '[data-pickwise-field="price"]';
      const expected = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(amount));
      const price = await waitFor(() => { const element = dom.window.document.querySelector(selector); return element?.textContent ? element : null; });
      assert.ok(price);
      assert.equal(price.textContent, expected);
      assert.equal(dom.window.document.querySelector("s").textContent, "$1,999.50");
      assert.equal(themeCalls, 0);
    });
  }
}

test("wishlist page and collection cards use the same heart shape", () => {
  const collectionHeart = uiSource.match(/<path d="([^"]+)"/)?.[1];
  const wishlistHeart = pageSource.match(/<path d="([^"]+)"/)?.[1];
  assert.ok(collectionHeart);
  assert.equal(wishlistHeart, collectionHeart);
});

test("Wishlist admin exposes the existing reset action with confirmation", () => {
  assert.match(adminSource, />Reset to defaults<\/s-button>/);
  assert.match(adminSource, /window\.confirm\("Reset all Wishlist settings to their defaults\?"\)/);
  assert.match(adminSource, /submit\(\{ intent: "reset" \}\)/);
});

test("Wishlist admin lets merchants select the app page or a Shopify page", () => {
  assert.match(adminSource, /query WishlistShopifyPages/);
  assert.match(adminSource, /Page shown when customers open Wishlist/);
  assert.match(adminSource, /Pickwise Wishlist page \(default\)/);
  assert.match(adminSource, /source: "custom"/);
});

test("Wishlist page and custom renderer stay inside the theme container", () => {
  assert.match(normalizedCssSource, /\[data-pickwise-wishlist-custom-renderer\]\{[^}]*width:100%!important;max-width:min\(100%,var\(--page-width,var\(--container-width,1440px\)\)\)!important/);
  assert.doesNotMatch(normalizedCssSource, /\[data-pickwise-wishlist-custom-renderer\]\{[^}]*max-width:100%!important/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-page\{[^}]*width:100%!important;max-width:100%!important;min-width:0;margin:0!important;[^}]*overflow-x:clip/);
  assert.doesNotMatch(normalizedCssSource, /\.pickwise-wishlist-page\{[^}]*width:100vw!important/);
});

test("selected Shopify page becomes the Wishlist destination and receives the grid mount", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <main id="MainContent"><h1>Saved items</h1></main>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0" data-shop-root="/"></div>
  </body>`, { url: "https://example.com/pages/saved-items", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.fetch = async (url) => {
    const settings = { enabled: true, general: { allowGuests: true, allowCustomers: true, mergeAfterLogin: false }, page: { source: "custom", customPageHandle: "saved-items" }, text: {} };
    return { ok: true, json: async () => String(url).includes("/settings") ? settings : { authenticated: false, customerWishlistAllowed: false } };
  };
  dom.window.eval(runtimeSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));

  const mount = await waitFor(() => dom.window.document.querySelector("#MainContent [data-pickwise-wishlist-page] .pickwise-wishlist-page-mount"));
  assert.ok(mount);
  assert.equal(dom.window.document.querySelector("[data-pickwise-wishlist]").dataset.pageUrl, "/pages/saved-items");
});

test("custom renderer binds Wishlist products into merchant-owned card markup", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <main id="MainContent">
      <div data-pickwise-wishlist-custom-renderer>
        <p data-pickwise-wishlist-loading>Loading</p>
        <div data-pickwise-wishlist-empty hidden>Empty</div>
        <div class="merchant-grid" data-pickwise-wishlist-custom-list></div>
        <template data-pickwise-wishlist-card-template>
          <article class="merchant-card" data-pickwise-card>
            <a data-pickwise-field="url"><img data-pickwise-field="image"></a>
            <a data-pickwise-field="title" data-pickwise-field-link="url"></a>
            <span data-pickwise-field="price"></span>
            <p data-pickwise-field="availability"></p>
            <select data-pickwise-field="variant"></select>
            <button data-pickwise-action="remove">Remove</button>
            <button data-pickwise-action="add-to-cart">Add</button>
            <p data-pickwise-field="status"></p>
          </article>
        </template>
      </div>
    </main>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0" data-shop-root="/"></div>
  </body>`, { url: "https://example.com/pages/saved-items", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.localStorage.setItem("pickwise_wishlist_v1_test.myshopify.com", JSON.stringify([{ productId: "123", variantId: "456" }]));
  dom.window.fetch = async (url) => {
    const path = String(url);
    if (path.includes("/settings")) return { ok: true, json: async () => ({ enabled: true, general: { allowGuests: true, allowCustomers: true, mergeAfterLogin: false }, page: { source: "custom", customPageHandle: "saved-items", showImage: true, showTitle: true, showPrice: true, showAvailability: true, showRemove: true, showAddToCart: true }, text: { addToCart: "Add to Cart", outOfStock: "Out of stock", removeFromWishlist: "Remove", removedSuccessfully: "Removed" } }) };
    if (path.includes("/session")) return { ok: true, json: async () => ({ authenticated: false, customerWishlistAllowed: false }) };
    if (path.includes("/products")) return { ok: true, json: async () => ({ products: [{ id: "123", title: "Merchant card product", url: "/products/card", image: "/card.jpg", imageAlt: "Card", available: true, price: "25.00 USD", currencyCode: "USD", variants: [{ id: "456", title: "Default", available: true }], variantId: "456" }] }) };
    if (path.includes("/cart.js")) return { ok: true, json: async () => ({ items: [] }) };
    return { ok: true, json: async () => ({}) };
  };
  dom.window.eval(runtimeSource);
  dom.window.eval(templateSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));

  const card = await waitFor(() => dom.window.document.querySelector(".merchant-grid .merchant-card"));
  assert.ok(card);
  assert.equal(card.querySelector('[data-pickwise-field="title"]').textContent, "Merchant card product");
  assert.equal(card.querySelector('[data-pickwise-field="url"]').getAttribute("href"), "/products/card");
  assert.equal(dom.window.document.querySelector("[data-pickwise-wishlist-page]"), null);
  card.querySelector('[data-pickwise-action="remove"]').click();
  assert.equal(card.isConnected, false);
  await waitFor(() => !dom.window.document.querySelector("[data-pickwise-wishlist-empty]").hidden);
  assert.equal(JSON.parse(dom.window.localStorage.getItem("pickwise_wishlist_v1_test.myshopify.com")).length, 0);
});

test("custom renderer keeps the existing grid visible while refreshed products load", () => {
  assert.match(templateSource, /const nextCards = document\.createDocumentFragment\(\)/);
  assert.match(templateSource, /list\.replaceChildren\(nextCards\)/);
  assert.doesNotMatch(templateSource, /setHidden\(empty, true\);\s*list\.replaceChildren\(\)/);
});

test("Wishlist products renderer block exposes the custom markup contract", () => {
  assert.match(rendererBlockSource, /"name": "Wishlist product grid"/);
  assert.match(rendererBlockSource, /data-pickwise-wishlist-custom-renderer/);
  assert.match(rendererBlockSource, /data-pickwise-wishlist-card-template/);
  assert.match(rendererBlockSource, /data-pickwise-field="title"/);
  assert.match(rendererBlockSource, /data-pickwise-action="remove"/);
  assert.match(rendererBlockSource, /data-pickwise-action="add-to-cart"/);
  assert.match(rendererBlockSource, /"default": "pickwise-wishlist-reference-grid"/);
  assert.match(rendererBlockSource, /class="pickwise-wishlist-reference-heart"/);
  assert.match(rendererBlockSource, /class="pickwise-wishlist-reference-cart"/);
  assert.match(rendererBlockSource, /data-pickwise-field="series"/);
  assert.match(rendererBlockSource, /data-pickwise-field="spec"/);
  assert.doesNotMatch(rendererBlockSource, />\{\{ block\.settings\.remove_text \| escape \}\}<\/button>/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-grid,\.pickwise-wishlist-template-grid\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\);[^}]*gap:32px 24px/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-media\{[^}]*aspect-ratio:4 \/ 3;[^}]*background:#f0f1f3/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-heart\{[^}]*width:32px;[^}]*height:32px;[^}]*border-radius:50%;[^}]*background:#fff;[^}]*color:#d9234e/);
});

test("Wishlist products renderer shows the reference empty state with an editable heading", () => {
  assert.match(rendererBlockSource, /class="pickwise-wishlist-reference-empty" data-pickwise-wishlist-empty hidden/);
  assert.match(rendererBlockSource, /"id": "empty_heading"[^\n]+"default": "Nothing saved yet"/);
  assert.match(rendererBlockSource, /pickwise-wishlist-reference-empty-heart/);
  assert.match(rendererBlockSource, /pickwise-wishlist-reference-empty-button/);
  assert.doesNotMatch(rendererBlockSource, /Find your size/i);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-empty:not\(\[hidden\]\)\{[^}]*width:min\(100%,640px\);[^}]*place-items:center/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-empty-heading\{[^}]*font-size:clamp\(30px,3vw,40px\)/);
});

test("Wishlist products renderer exposes merchant-configurable product colors", () => {
  assert.match(rendererBlockSource, /--pickwise-card-title-color:\s*\{\{ block\.settings\.title_color \}\}/);
  assert.match(rendererBlockSource, /"id":\s*"spec_color"/);
  assert.match(rendererBlockSource, /"id":\s*"price_color"/);
  assert.match(rendererBlockSource, /"id":\s*"cart_color"/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-name\{[^}]*color:var\(--pickwise-card-title-color,inherit\)/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-reference-cart\{[^}]*color:var\(--pickwise-card-cart-color,inherit\)/);
});

test("wishlist icon uses the configured border radius and a 17px page heart", () => {
  assert.match(normalizedCssSource, /\.pickwise-wishlist-button--icon-only\{[^}]*border-radius:var\(--pwl-radius,8px\)/);
  assert.match(pageSource, /setProperty\("--pwl-radius", `\$\{button\.borderRadius\}px`\)/);
  assert.match(pageSource, /setProperty\("--pwl-heart-size", "17px"\)/);
});

test("wishlist page uses the Iluma reference header, toolbar, grid, and card styling", () => {
  assert.match(pageSource, /className = "pickwise-wishlist-page-header"/);
  assert.match(pageSource, /className = "pickwise-wishlist-page-toolbar"/);
  assert.match(pageSource, /className = "pickwise-wishlist-page-count"/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-page\{[^}]*max-width:100%!important;[^}]*padding:0 0 48px!important;[^}]*background:var\(--pwl-page-bg,#0c1229\)/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-page-mount \.pickwise-wishlist-page-header h1\{[^}]*font-size:clamp\(44px,4\.45vw,64px\)!important;[^}]*text-transform:uppercase/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-grid\{[^}]*gap:32px 24px/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-page-remove\{[^}]*width:32px!important;[^}]*border-radius:50%!important;[^}]*background:#fff!important;[^}]*color:#d9234e!important/);
});

test("wishlist page colors are driven by App Settings with dark defaults", () => {
  for (const variable of ["--pwl-page-bg", "--pwl-page-heading", "--pwl-page-text", "--pwl-page-accent", "--pwl-page-button-bg", "--pwl-page-button-text"]) assert.match(pageSource, new RegExp(`setProperty\\("${variable}"`));
  assert.match(normalizedCssSource, /background:var\(--pwl-page-bg,#0c1229\)/);
  assert.match(normalizedCssSource, /color:var\(--pwl-page-heading,#fff\)/);
  assert.match(normalizedCssSource, /color:var\(--pwl-page-button-text,#fff\)/);
  assert.match(normalizedCssSource, /background:var\(--pwl-page-button-bg,#d9234e\)/);
});

test("wishlist page replaces unreadable light text on a white background", () => {
  assert.match(pageSource, /backgroundLuminance > 0\.5 && contrast < 4\.5 \? fallback : foreground/);
  assert.match(pageSource, /readableTextColor\(settings\.headingColor \|\| "#FFFFFF", backgroundColor, "#111111"\)/);
  assert.match(pageSource, /readableTextColor\(settings\.textColor \|\| "#FFFFFF", backgroundColor, "#333333"\)/);
});

test("unused manual wishlist blocks are removed and the product button stays unavailable in headers", () => {
  assert.equal(existsSync(headerBlockUrl), false);
  assert.equal(existsSync(wishlistPageBlockUrl), false);
  assert.match(productBlockSource, /"disabled_on":\{"groups":\["header"\]\}/);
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
  assert.match(normalizedCssSource, /\.pickwise-wishlist-header-link\{[^}]*width:46px!important;[^}]*height:46px!important/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-header-heart\{[^}]*width:22px;[^}]*height:22px/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-header-count\{[^}]*width:18px!important;[^}]*height:18px!important;[^}]*background:#d9234e!important/);
});

test("wishlist header uses the supplied filled heart SVG", () => {
  assert.match(headerSource, /viewBox="0 0 261 234"/);
  assert.match(headerSource, /M252\.2,60\.1c-5\.4-18\.4/);
  assert.match(cssSource, /\.pickwise-wishlist-header-heart svg \{[^}]*fill: currentColor;[^}]*stroke: none;/s);
});

test("wishlist page saved hearts use the configured button background color", () => {
  assert.match(normalizedCssSource, /\.pickwise-wishlist-page-remove\[aria-pressed=true\] \[data-heart\]\{color:var\(--pwl-page-button-bg,#d9234e\)!important\}/);
});

test("empty wishlist matches the reference content and layout", () => {
  assert.match(pageSource, /Nothing saved yet/);
  assert.match(pageSource, /pickwise-wishlist-empty-icon/);
  assert.match(pageSource, /Explore products/);
  assert.match(pageSource, /Find your size/);
  assert.match(pageSource, /Saved on this device\. Items are not linked to your account\./);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-empty\{display:grid;max-width:640px;justify-items:center;gap:16px;margin:0 auto;padding:32px 0 8px;text-align:center\}/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-empty-icon\{[^}]*width:48px;[^}]*height:48px;[^}]*color:var\(--pwl-page-button-bg,#d9234e\)/);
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

test("wishlist icon mounts on Iluma collection product cards", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0"></div>
    <ul class="mc__grid"><li class="mc__item"><article class="ilm-pcard"><div class="ilm-pcard__media"><a class="ilm-pcard__slide" href="/products/iluma-fire">Product image</a></div><h3 class="ilm-pcard__name"><a href="/products/iluma-fire">Iluma Fire</a></h3></article></li></ul>
  </body>`, { url: "https://example.com/collections/all", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  const settings = {
    enabled: true,
    general: { showOnProductCards: true, showOnProductPages: true, allowGuests: true, allowCustomers: true, mergeAfterLogin: false, floatingWishlist: false },
    button: { type: "icon", iconStyle: "outline", defaultIconColor: "#fff", activeIconColor: "#fff", iconBackgroundColor: "#f00", backgroundColor: "#fff", borderColor: "#000", borderRadius: 8, padding: 10, iconSize: 20 },
    text: { addToWishlist: "Add to Wishlist", addedToWishlist: "Added", removeFromWishlist: "Remove from Wishlist", removedSuccessfully: "Removed", addedSuccessfully: "Added" },
  };
  dom.window.fetch = async (url) => {
    const path = String(url);
    const body = path.includes("/settings") ? settings : path.includes("/session") ? { authenticated: false, customerWishlistAllowed: false } : path.includes("/products") ? { products: [{ id: "123", handle: "iluma-fire", variantId: "456" }] } : { products: [] };
    return { ok: true, json: async () => body };
  };
  dom.window.eval(runtimeSource);
  dom.window.eval(uiSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  const host = await waitFor(() => {
    const candidate = dom.window.document.querySelector(".ilm-pcard__media > [data-pickwise-wishlist-product]");
    return candidate?.dataset.productId === "123" ? candidate : null;
  });
  assert.ok(host);
  assert.ok(host.classList.contains("pickwise-wishlist-card-icon-overlay"));
  assert.ok(host.querySelector(".pickwise-wishlist-button--icon-only svg"));
  assert.equal(host.parentElement.classList.contains("pickwise-wishlist-card-layer"), false, "isolating the image would put the stretched product link above the heart");
  assert.ok(host.closest(".ilm-pcard").classList.contains("pickwise-wishlist-card-layer"));
  const button = host.querySelector("button");
  const click = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true });
  button.dispatchEvent(click);
  await waitFor(() => button.getAttribute("aria-pressed") === "true");
  assert.equal(click.defaultPrevented, true);
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(dom.window.location.pathname, "/collections/all");
  assert.equal(JSON.parse(dom.window.localStorage.getItem("pickwise_wishlist_v1_test.myshopify.com"))[0].productId, "123");
});

test("product-card wishlist icon uses the reference default, hover, and saved styles", () => {
  assert.match(normalizedCssSource, /\.pickwise-wishlist-card-icon-overlay \.pickwise-wishlist-button--icon-only\{[^}]*width:32px!important;[^}]*height:32px!important;[^}]*border-radius:50%!important;[^}]*background:rgba\(15,22,50,\.38\)!important;[^}]*backdrop-filter:blur\(6px\)/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-card-icon-overlay \.pickwise-wishlist-button--icon-only:hover,[^{]+\{background:rgba\(15,22,50,\.72\)!important;color:#fff!important\}/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-card-icon-overlay \.pickwise-wishlist-button--icon-only\[aria-pressed=true\][^{]*\{background:#fff!important;color:#d9234e!important\}/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-card-icon-overlay \.pickwise-wishlist-button--icon-only\[aria-pressed=true\] \[data-heart\]\{color:#d9234e!important\}/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-card-icon-overlay \.pickwise-wishlist-button--icon-only \[data-heart\]\{width:16px!important;height:16px!important\}/);
});

test("product-page icon setting renders the reference SAVE button below Iluma buy controls", async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-pickwise-wishlist data-settings-url="/wishlist/settings" data-session-url="/wishlist/session" data-items-url="/wishlist/items" data-add-url="/wishlist/add" data-remove-url="/wishlist/remove" data-merge-url="/wishlist/merge" data-shop="test.myshopify.com" data-customer="0"></div>
    <div class="mp-buy"><div class="mp-buy__buttons">Add to cart and Shop Pay</div><div class="mp-buy__app"><span class="pickwise-wishlist-product" data-pickwise-wishlist-product data-pickwise-product-block data-product-id="123" data-variant-id="456"></span></div></div>
  </body>`, { url: "https://example.com/products/iluma-fire", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.localStorage.setItem("pickwise_wishlist_v1_test.myshopify.com", JSON.stringify([{ productId: "123", variantId: "456" }]));
  const settings = {
    enabled: true,
    general: { showOnProductCards: true, showOnProductPages: true, allowGuests: true, allowCustomers: true, mergeAfterLogin: false, floatingWishlist: false },
    button: { type: "icon", iconStyle: "outline", productPosition: "image_overlay", defaultIconColor: "#fff", activeIconColor: "#d9234e", iconBackgroundColor: "transparent", backgroundColor: "transparent", borderColor: "#fff", borderRadius: 2, padding: 10, iconSize: 18 },
    text: { addToWishlist: "Add to Wishlist", addedToWishlist: "Added", removeFromWishlist: "Remove from Wishlist", removedSuccessfully: "Removed", addedSuccessfully: "Added" },
  };
  dom.window.fetch = async (url) => {
    const body = String(url).includes("/settings") ? settings : { authenticated: false, customerWishlistAllowed: false };
    return { ok: true, json: async () => body };
  };
  dom.window.eval(runtimeSource);
  dom.window.eval(uiSource);
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded"));
  const host = await waitFor(() => dom.window.document.querySelector(".pickwise-wishlist-pdp-save"));
  const button = host.querySelector("button");
  assert.equal(dom.window.document.querySelector(".mp-buy__buttons").nextElementSibling, host);
  assert.equal(button.textContent, "Saved");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(button.querySelector("[data-heart]").dataset.filled, "true");
});

test("product-page SAVE button matches the reference dimensions and active heart color", () => {
  assert.match(normalizedCssSource, /\.pickwise-wishlist-pdp-save \.pickwise-wishlist-button--icon-only\{[^}]*height:46px!important;[^}]*min-width:98px!important;[^}]*border:1px solid rgba\(255,255,255,\.18\)!important/);
  assert.match(normalizedCssSource, /\.pickwise-wishlist-pdp-save \.pickwise-wishlist-button--icon-only\[aria-pressed=true\] \[data-heart\]\{color:#d9234e!important\}/);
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
