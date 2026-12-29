(() => {
  const SELECTOR = "[data-pickwise-wishlist-custom-renderer]";
  const LIMIT = 300;
  let runtime, rendering = false, rerender = false, pageViewTracked = false;
  const formatPrice = (amount, currencyCode) => {
    const value = Number(amount);
    if (!Number.isFinite(value)) return "";
    const currency = currencyCode || window.Shopify?.currency?.active;
    try { return new Intl.NumberFormat(document.documentElement.lang || undefined, { style: "currency", currency }).format(value); }
    catch { return `${value.toFixed(2)} ${currencyCode || ""}`.trim(); }
  };
  const productEndpoint = (state, endpoint) => {
    const url = new URL(endpoint(state.root, "settings"), location.href);
    url.pathname = url.pathname.replace(/settings\/?$/, "products");
    return url;
  };
  const cartVariantIds = async (state) => {
    if (state.templateCartVariantIds) return state.templateCartVariantIds;
    const ids = new Set();
    try {
      const root = state.root.dataset.shopRoot || window.Shopify?.routes?.root || "/";
      const response = await fetch(`${root}cart.js`, { headers: { Accept: "application/json" }, credentials: "same-origin" });
      if (response.ok) for (const item of (await response.json()).items || []) ids.add(String(item.variant_id));
    } catch {}
    state.templateCartVariantIds = ids;
    return ids;
  };
  const setHidden = (element, hidden) => { if (element) element.hidden = hidden; };
  const setText = (root, field, value) => root.querySelectorAll(`[data-pickwise-field="${field}"]`).forEach((element) => { element.textContent = value || ""; });
  const setLinks = (root, url) => root.querySelectorAll('[data-pickwise-field="url"], [data-pickwise-field-link="url"]').forEach((element) => { if (element.tagName === "A") element.href = url || "#"; });
  const addToCart = async ({ state, track }, product, variantId, button, status, addedIds) => {
    button.disabled = true;
    button.textContent = "Adding…";
    status.textContent = "";
    try {
      const root = state.root.dataset.shopRoot || window.Shopify?.routes?.root || "/";
      const response = await fetch(`${root}cart/add.js`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ items: [{ id: variantId, quantity: 1 }] }) });
      if (!response.ok) throw new Error();
      addedIds.add(String(variantId));
      button.textContent = "Added to cart";
      track?.("wishlist_add_to_cart", { productId: product.id, variantId });
      document.dispatchEvent(new CustomEvent("pickwise-wishlist:cart-added", { detail: { variantId } }));
    } catch {
      status.textContent = "Could not add this item to cart. Please try again.";
      button.textContent = state.settings.text.addToCart;
    } finally { button.disabled = addedIds.has(String(variantId)); }
  };
  const createCard = (renderer, product, context, addedIds, cartReady) => {
    const template = renderer.querySelector("template[data-pickwise-wishlist-card-template]");
    if (!template) return null;
    const fragment = template.content.cloneNode(true);
    const card = fragment.querySelector("[data-pickwise-card]") || fragment.firstElementChild;
    if (!card) return null;
    card.dataset.productId = String(product.id);
    const settings = context.state.settings.page;
    const saved = context.state.items.get(context.key(product.id));
    let selectedVariant = saved?.variantId || product.variantId || product.variants?.find((variant) => variant.available)?.id || null;
    setLinks(card, product.url);
    setText(card, "title", product.title);
    setText(card, "series", product.productType || "");
    setText(card, "price", settings.showPrice && product.price ? formatPrice(product.price.split(" ")[0], product.currencyCode) : "");
    const compare = card.querySelector('[data-pickwise-field="compare-price"]');
    if (compare) { compare.textContent = settings.showPrice && product.compareAtPrice ? formatPrice(product.compareAtPrice, product.currencyCode) : ""; compare.hidden = !compare.textContent; }
    setText(card, "availability", settings.showAvailability ? (product.available ? "In stock" : context.state.settings.text.outOfStock) : "");
    const syncSpec = () => { const selected = product.variants?.find((item) => String(item.id) === String(selectedVariant)); const variantTitle = selected?.title && selected.title !== "Default Title" ? selected.title : ""; setText(card, "spec", variantTitle || (settings.showAvailability ? (product.available ? "In stock" : context.state.settings.text.outOfStock) : "")); };
    const image = card.querySelector('[data-pickwise-field="image"]');
    if (image) { image.hidden = !settings.showImage || !product.image; if (!image.hidden) { image.src = product.image; image.alt = product.imageAlt || product.title; } }
    card.querySelectorAll('[data-pickwise-field="title"], [data-pickwise-field-link="url"]').forEach((element) => { element.hidden = !settings.showTitle; });
    const variant = card.querySelector('[data-pickwise-field="variant"]');
    const cart = card.querySelector('[data-pickwise-action="add-to-cart"]');
    const remove = card.querySelector('[data-pickwise-action="remove"]');
    const status = card.querySelector('[data-pickwise-field="status"]') || document.createElement("span");
    if (variant) {
      variant.replaceChildren();
      for (const item of product.variants || []) { const option = document.createElement("option"); option.value = item.id; option.textContent = `${item.title}${item.available ? "" : ` — ${context.state.settings.text.outOfStock}`}`; option.disabled = !item.available; option.selected = String(item.id) === String(selectedVariant); variant.append(option); }
      variant.hidden = (product.variants?.length || 0) <= 1;
      variant.setAttribute("aria-label", `Choose ${product.title} variant`);
      variant.addEventListener("change", () => { selectedVariant = variant.value; syncSpec(); syncCart(); });
    }
    let cartLoaded = Boolean(context.state.templateCartVariantIds);
    const syncCart = () => {
      if (!cart) return;
      const selected = product.variants?.find((item) => String(item.id) === String(selectedVariant));
      const added = addedIds.has(String(selectedVariant));
      cart.hidden = !settings.showAddToCart || !product.variants?.length;
      cart.disabled = !cartLoaded || !selectedVariant || !selected?.available || added;
      cart.textContent = added ? "Added to cart" : context.state.settings.text.addToCart;
    };
    if (remove) {
      remove.hidden = !settings.showRemove;
      remove.setAttribute("aria-label", context.state.settings.text.removeFromWishlist);
      remove.addEventListener("click", () => {
        remove.disabled = true;
        card.remove();
        void context.toggle({ dataset: { productId: String(product.id), variantId: selectedVariant } });
      });
    }
    if (cart) cart.addEventListener("click", () => { if (selectedVariant) void addToCart(context, product, selectedVariant, cart, status, addedIds); });
    syncSpec();
    syncCart();
    void cartReady.then((ids) => { for (const id of ids) addedIds.add(id); cartLoaded = true; syncCart(); });
    return fragment;
  };
  const render = async () => {
    if (!runtime?.state?.settings?.enabled) return;
    if (rendering) { rerender = true; return; }
    const renderers = [...document.querySelectorAll(SELECTOR)];
    if (!renderers.length) return;
    rendering = true;
    try {
      const ids = [...runtime.state.items.keys()].slice(0, LIMIT);
      for (const renderer of renderers) {
        const list = renderer.querySelector("[data-pickwise-wishlist-custom-list]");
        const empty = renderer.querySelector("[data-pickwise-wishlist-empty]");
        const loading = renderer.querySelector("[data-pickwise-wishlist-loading]");
        if (!list) continue;
        setHidden(loading, Boolean(list.children.length));
        setHidden(empty, true);
      }
      if (!ids.length) {
        for (const renderer of renderers) {
          renderer.querySelector("[data-pickwise-wishlist-custom-list]")?.replaceChildren();
          setHidden(renderer.querySelector("[data-pickwise-wishlist-loading]"), true);
          setHidden(renderer.querySelector("[data-pickwise-wishlist-empty]"), false);
        }
        return;
      }
      const url = productEndpoint(runtime.state, runtime.endpoint); url.searchParams.set("ids", ids.join(","));
      const cartReady = cartVariantIds(runtime.state);
      const addedIds = runtime.state.templateCartVariantIds || new Set();
      const products = await runtime.request(url.href).then((result) => result.products || []);
      const productsById = new Map(products.map((product) => [String(product.id), product]));
      for (const renderer of renderers) {
        const list = renderer.querySelector("[data-pickwise-wishlist-custom-list]");
        const nextCards = document.createDocumentFragment();
        for (const [index, id] of ids.entries()) { const product = productsById.get(String(id)); if (!product) continue; const card = createCard(renderer, product, runtime, addedIds, cartReady); if (card) { const image = card.querySelector('[data-pickwise-field="image"]'); if (image && index < (runtime.state.settings.page.productsPerRow || 4)) image.loading = "eager"; nextCards.append(card); } }
        list.replaceChildren(nextCards);
        setHidden(renderer.querySelector("[data-pickwise-wishlist-loading]"), true);
        setHidden(renderer.querySelector("[data-pickwise-wishlist-empty]"), Boolean(list.children.length));
      }
    } catch {
      for (const renderer of document.querySelectorAll(SELECTOR)) { const loading = renderer.querySelector("[data-pickwise-wishlist-loading]"); if (loading) loading.textContent = "Wishlist could not be loaded. Please refresh the page."; }
    } finally {
      rendering = false;
      if (rerender) { rerender = false; void render(); }
    }
  };
  document.addEventListener("pickwise-wishlist:runtime-ready", (event) => { runtime = event.detail; if (!pageViewTracked && document.querySelector(SELECTOR)) { pageViewTracked = true; runtime.track?.("wishlist_page_viewed"); } void render(); });
  document.addEventListener("pickwise-wishlist:refresh", () => { if (runtime) void render(); });
  document.addEventListener("pickwise-wishlist:products-updated", () => { if (runtime) void render(); });
})();
