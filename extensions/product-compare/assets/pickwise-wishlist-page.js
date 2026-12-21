(() => {
  const LIMIT = 300;
  const PAGE_SIZE = 16;
  let state, endpoint, request, key, toggle, track, pageViewTracked = false, cartVariantIds, cartVariantIdsPromise, currentPage = 1;
  const loadCartVariantIds = () => {
    if (cartVariantIds) return Promise.resolve(cartVariantIds);
    if (!cartVariantIdsPromise) cartVariantIdsPromise = (async () => {
      const ids = new Set();
      try {
        const root = state.root.dataset.shopRoot || window.Shopify?.routes?.root || "/";
        const response = await fetch(`${root}cart.js`, { headers: { Accept: "application/json" }, credentials: "same-origin" });
        if (response.ok) {
          const cart = await response.json();
          for (const item of cart.items || []) ids.add(String(item.variant_id));
        }
      } catch {}
      cartVariantIds = ids;
      return ids;
    })();
    return cartVariantIdsPromise;
  };
  const formatPrice = (amount, currencyCode) => {
    const value = Number(amount);
    if (!Number.isFinite(value)) return "";
    const shopify = window.Shopify;
    const moneyFormat = shopify?.money_format || shopify?.money_with_currency_format;
    if (typeof shopify?.formatMoney === "function" && moneyFormat) return shopify.formatMoney(Math.round(value * 100), moneyFormat);
    const currency = shopify?.currency?.active || currencyCode;
    try { return new Intl.NumberFormat(document.documentElement.lang || undefined, { style: "currency", currency }).format(value); }
    catch { return `${value.toFixed(2)} ${currencyCode || ""}`.trim(); }
  };
  const loadProducts = async (ids) => {
    const url = new URL(endpoint(state.root, "settings"), location.href);
    url.pathname = url.pathname.replace(/settings\/?$/, "products");
    url.searchParams.set("ids", ids.join(","));
    const result = await request(url.href);
    return result.products || [];
  };
  const colorLuminance = (value) => {
    const hex = String(value || "").replace("#", "");
    if (!/^[0-9a-f]{6}$/i.test(hex)) return 0;
    const channels = [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255).map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
  };
  const readableTextColor = (foreground, background, fallback) => {
    const foregroundLuminance = colorLuminance(foreground);
    const backgroundLuminance = colorLuminance(background);
    const contrast = (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
    return backgroundLuminance > 0.5 && contrast < 4.5 ? fallback : foreground;
  };
  const renderPage = async () => {
    const page = document.querySelector("[data-pickwise-wishlist-page]");
    if (!page || !state.settings?.enabled) return;
    const mount = page.querySelector(".pickwise-wishlist-page-mount"); if (!mount) return;
    const settings = state.settings.page;
    const backgroundColor = settings.backgroundColor || "#0C1229";
    const headingColor = readableTextColor(settings.headingColor || "#FFFFFF", backgroundColor, "#111111");
    const textColor = readableTextColor(settings.textColor || "#FFFFFF", backgroundColor, "#333333");
    page.style.setProperty("--pwl-page-bg", backgroundColor);
    page.style.setProperty("--pwl-page-heading", headingColor);
    page.style.setProperty("--pwl-page-text", textColor);
    page.style.setProperty("--pwl-page-accent", settings.accentColor || "#FBA92A");
    page.style.setProperty("--pwl-page-button-bg", settings.buttonBackgroundColor || "#D9234E");
    page.style.setProperty("--pwl-page-button-text", settings.buttonTextColor || "#FFFFFF");
    if (!state.items.size) {
      const header = document.createElement("header"); header.className = "pickwise-wishlist-page-header";
      const eyebrow = document.createElement("p"); eyebrow.className = "pickwise-wishlist-page-eyebrow"; eyebrow.textContent = "Wishlist";
      const title = document.createElement("h1"); title.textContent = settings.title || state.settings.text.myWishlist;
      const description = document.createElement("p"); description.className = "pickwise-wishlist-page-description"; description.textContent = settings.description || "Fireplaces and add-ons you have saved on this device.";
      header.append(eyebrow, title, description);
      const empty = document.createElement("div"); empty.className = "pickwise-wishlist-empty";
      const icon = document.createElement("span"); icon.className = "pickwise-wishlist-empty-icon"; icon.setAttribute("aria-hidden", "true"); icon.innerHTML = '<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M12 21s-7.2-4.35-9.33-8.43C.95 9.27 2.03 5.2 5.58 4.18 8.13 3.45 10.28 4.8 12 6.84c1.72-2.04 3.87-3.39 6.42-2.66 3.55 1.02 4.63 5.09 2.91 8.39C19.2 16.65 12 21 12 21Z"/></svg>';
      const heading = document.createElement("h2"); heading.textContent = "Nothing saved yet";
      const message = document.createElement("p"); message.className = "pickwise-wishlist-empty-lead"; message.textContent = "Tap the heart on any product to keep it here while you browse and plan.";
      const actions = document.createElement("div"); actions.className = "pickwise-wishlist-empty-actions";
      const shopRoot = (state.root.dataset.shopRoot || "/").replace(/\/?$/, "/");
      if (settings.showContinueShopping) { const go = document.createElement("a"); go.className = "pickwise-wishlist-button pickwise-wishlist-empty-primary"; go.href = `${shopRoot}collections/all`; go.textContent = state.settings.text.continueShopping || "Explore products"; actions.append(go); }
      const size = document.createElement("a"); size.className = "pickwise-wishlist-empty-secondary"; size.href = `${shopRoot}pages/size-guide/index.html`; size.textContent = "Find your size →"; actions.append(size);
      const note = document.createElement("p"); note.className = "pickwise-wishlist-empty-note"; note.textContent = "Saved on this device. Items are not linked to your account.";
      empty.append(icon, heading, message, actions, note);
      mount.replaceChildren(header, empty);
      return;
    }
    const allIds = [...state.items.keys()].slice(0, LIMIT);
    const pageCount = Math.max(1, Math.ceil(allIds.length / PAGE_SIZE));
    currentPage = Math.min(currentPage, pageCount);
    const pageIds = allIds.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
    const cacheKey = pageIds.join(",");
    if (!state.productPageCache) state.productPageCache = new Map();
    if (!state.productPageCache.has(cacheKey)) { try { state.productPageCache.set(cacheKey, await loadProducts(pageIds)); } catch { const message = document.createElement("p"); message.textContent = "Wishlist could not be loaded."; const retry = document.createElement("button"); retry.type = "button"; retry.className = "pickwise-wishlist-button"; retry.textContent = "Retry"; retry.addEventListener("click", () => { state.productPageCache.delete(cacheKey); renderPage(); }); mount.replaceChildren(message, retry); return; } }
    state.products = state.productPageCache.get(cacheKey);
    await loadCartVariantIds();
    const header = document.createElement("header"); header.className = "pickwise-wishlist-page-header";
    const eyebrow = document.createElement("p"); eyebrow.className = "pickwise-wishlist-page-eyebrow"; eyebrow.textContent = "Wishlist";
    const title = document.createElement("h1"); title.textContent = settings.title || state.settings.text.myWishlist;
    const description = document.createElement("p"); description.className = "pickwise-wishlist-page-description"; description.textContent = settings.description || "Fireplaces and add-ons you have saved on this device.";
    header.append(eyebrow, title, description);
    const toolbar = document.createElement("div"); toolbar.className = "pickwise-wishlist-page-toolbar";
    const count = document.createElement("strong"); count.className = "pickwise-wishlist-page-count"; count.textContent = `${allIds.length} saved ${allIds.length === 1 ? "item" : "items"}`;
    const device = document.createElement("span"); device.className = "pickwise-wishlist-page-device"; device.textContent = "Saved on this device. Items are not linked to your account.";
    toolbar.append(count, device);
    const grid = document.createElement("div"); grid.className = settings.layout === "list" ? "pickwise-wishlist-grid pickwise-wishlist-list" : "pickwise-wishlist-grid"; grid.style.setProperty("--pwl-columns", String(settings.productsPerRow));
    const pageProducts = [...state.products, ...pageIds.filter((id) => !state.products.some((product) => key(product.id) === key(id))).map((id) => ({ id, title: "Unavailable product", unavailable: true }))];
    pageProducts.forEach((product) => { const card = document.createElement("article"); card.className = "pickwise-wishlist-card"; if (!product.unavailable && settings.showImage && product.image) { const img = document.createElement("img"); img.src = product.image; img.alt = product.imageAlt || product.title; img.loading = "lazy"; card.append(img); } const link = document.createElement("a"); link.href = product.url || "#"; link.textContent = product.title; if (settings.showTitle) card.append(link); if (!product.unavailable && settings.showPrice) { const price = document.createElement("p"); price.textContent = product.price ? formatPrice(product.price.split(" ")[0], product.currencyCode) : ""; card.append(price); if (product.compareAtPrice) { const compare = document.createElement("s"); compare.textContent = formatPrice(product.compareAtPrice, product.currencyCode); card.append(compare); } } if (settings.showAvailability) { const available = document.createElement("p"); available.textContent = product.available ? "In stock" : state.settings.text.outOfStock; card.append(available); }
      const saved = state.items.get(key(product.id)); let selectedVariant = saved?.variantId || product.variantId;
      if (product.variants?.length > 1 && !saved?.variantId) { const select = document.createElement("select"); select.setAttribute("aria-label", `Choose ${product.title} variant`); product.variants.forEach((variant) => { const option = document.createElement("option"); option.value = variant.id; option.textContent = `${variant.title}${variant.available ? "" : ` — ${state.settings.text.outOfStock}`}`; option.disabled = !variant.available; select.append(option); }); select.addEventListener("change", () => { selectedVariant = select.value; const cart = card.querySelector("[data-wishlist-cart]"); const variant = product.variants.find((item) => item.id === selectedVariant); const added = cartVariantIds.has(String(selectedVariant)); if (cart) { cart.textContent = added ? "Added to cart" : state.settings.text.addToCart; cart.disabled = added || !variant?.available; } }); card.append(select); }
      if (settings.showRemove) { const remove = document.createElement("button"); const button = state.settings.button; remove.type = "button"; remove.className = "pickwise-wishlist-button pickwise-wishlist-button--icon-only pickwise-wishlist-page-remove"; remove.setAttribute("aria-label", state.settings.text.removeFromWishlist); remove.setAttribute("aria-pressed", "true"); remove.style.setProperty("--pwl-color", button.defaultIconColor); remove.style.setProperty("--pwl-active", button.activeIconColor); remove.style.setProperty("--pwl-bg", button.iconBackgroundColor); remove.style.setProperty("--pwl-radius", `${button.borderRadius}px`); remove.style.setProperty("--pwl-heart-size", "17px"); const heart = document.createElement("span"); heart.dataset.heart = ""; heart.dataset.filled = "true"; heart.setAttribute("aria-hidden", "true"); heart.innerHTML = '<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M12 21s-7.2-4.35-9.33-8.43C.95 9.27 2.03 5.2 5.58 4.18 8.13 3.45 10.28 4.8 12 6.84c1.72-2.04 3.87-3.39 6.42-2.66 3.55 1.02 4.63 5.09 2.91 8.39C19.2 16.65 12 21 12 21Z"/></svg>'; remove.append(heart); remove.addEventListener("click", () => toggle({ dataset: { productId: product.id, variantId: selectedVariant } })); card.append(remove); }
      if (!product.unavailable && settings.showAddToCart && product.variants?.length) { const cart = document.createElement("button"); cart.type = "button"; cart.className = "pickwise-wishlist-button"; cart.dataset.wishlistCart = ""; cart.textContent = cartVariantIds.has(String(selectedVariant)) ? "Added to cart" : state.settings.text.addToCart; cart.disabled = !selectedVariant || !product.variants.some((v) => v.id === selectedVariant && v.available) || cartVariantIds.has(String(selectedVariant)); cart.setAttribute("aria-live", "polite"); cart.addEventListener("click", async () => { cart.disabled = true; cart.textContent = "Adding…"; card.querySelector(".pickwise-wishlist-status")?.remove(); try { const root = state.root.dataset.shopRoot || window.Shopify?.routes?.root || "/"; const res = await fetch(`${root}cart/add.js`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ items: [{ id: selectedVariant, quantity: 1 }] }) }); if (!res.ok) throw new Error(); cartVariantIds.add(String(selectedVariant)); cart.textContent = "Added to cart"; track?.("wishlist_add_to_cart", { productId: product.id, variantId: selectedVariant }); document.dispatchEvent(new CustomEvent("pickwise-wishlist:cart-added", { detail: { variantId: selectedVariant } })); } catch { const status = document.createElement("p"); status.className = "pickwise-wishlist-status"; status.setAttribute("role", "alert"); status.textContent = "Could not add this item to cart. Please try again."; card.append(status); cart.textContent = state.settings.text.addToCart; } finally { cart.disabled = cartVariantIds.has(String(selectedVariant)); } }); card.append(cart); } grid.append(card); });
    mount.replaceChildren(header, toolbar, grid);
    if (pageCount > 1) {
      mount.append(window.PickwiseWishlistPagination(currentPage, pageCount, (page) => { currentPage = page; renderPage(); }));
    }
  };
  const receive = (event) => { ({ state, endpoint, request, key, toggle, track } = event.detail); if (!pageViewTracked && document.querySelector("[data-pickwise-wishlist-page]")) { pageViewTracked = true; track?.("wishlist_page_viewed"); } void renderPage(); };
  document.addEventListener('pickwise-wishlist:runtime-ready', receive);
  document.addEventListener('pickwise-wishlist:refresh', () => { if (!state) return; if (state.productPageCache) state.productPageCache.clear(); void renderPage(); });
})();
