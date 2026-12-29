(() => {
  const ROOT = "[data-pickwise-wishlist]";
  const VERSION = 1;
  const LIMIT = 300;
  const instances = new Set();
  const state = { ready: false, settings: null, items: new Map(), root: null, busy: new Set() };
  const safeJson = (value) => { try { const parsed = JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.productId === "string" && /^\d+$/.test(x.productId)).slice(0, LIMIT) : []; } catch { return []; } };
  const storageKey = (shop) => `pickwise_wishlist_v${VERSION}_${shop}`;
  const localRead = (shop) => { try { return safeJson(localStorage.getItem(storageKey(shop))); } catch { return []; } };
  const localWrite = (shop) => { try { localStorage.setItem(storageKey(shop), JSON.stringify([...state.items.values()].slice(0, LIMIT))); } catch {} };
  const endpoint = (root, name) => root.dataset[`${name}Url`];
  const networkRequest = async (url, options) => { const response = await fetch(url, { credentials: "same-origin", ...options, headers: { Accept: "application/json", ...(options?.body ? { "Content-Type": "application/json" } : {}), ...options?.headers } }); const payload = await response.json().catch(() => ({})); if (!response.ok) throw new Error(payload.error || "Wishlist request failed"); return payload; };
  const pendingProducts = new Map();
  const request = async (url, options) => {
    const target = new URL(url, location.href);
    if (options?.method && options.method !== "GET" || target.origin !== location.origin || !/\/wishlist\/products\/?$/.test(target.pathname)) return networkRequest(url, options);
    // Cache public product details only. Customer wishlist membership is always fetched fresh.
    const cacheKey = `pickwise-products-v2:${state.root?.dataset.shop}:${window.Shopify?.currency?.active || ""}:${window.Shopify?.country || ""}:${document.documentElement.lang}:${target.href}`;
    let cached;
    try {
      const entry = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (entry && Date.now() - entry.savedAt < 60_000 && Array.isArray(entry.payload?.products)) cached = entry.payload;
    } catch {}
    if (!pendingProducts.has(cacheKey)) {
      const pending = networkRequest(url, options).then((payload) => {
        if (Array.isArray(payload.products)) {
          try { sessionStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), payload })); } catch {}
          if (cached && JSON.stringify(cached) !== JSON.stringify(payload)) document.dispatchEvent(new CustomEvent("pickwise-wishlist:products-updated"));
        }
        return payload;
      }).finally(() => pendingProducts.delete(cacheKey));
      pendingProducts.set(cacheKey, pending);
    }
    const pending = pendingProducts.get(cacheKey);
    if (cached) { void pending.catch(() => {}); return cached; }
    return pending;
  };
  const customerMode = () => Boolean(state.root?.dataset.customer === "1" && state.settings?.customerAuthenticated);
  const key = (productId) => String(productId);
  const announce = (message) => { if (!state.root) return; let live = state.root.querySelector("[data-pickwise-live]"); if (!live) { live = document.createElement("span"); live.dataset.pickwiseLive = ""; live.className = "pickwise-wishlist-visually-hidden"; live.setAttribute("role", "status"); live.setAttribute("aria-live", "polite"); state.root.append(live); } live.textContent = message; };
  const configurePageDestination = (root, pageSettings = {}) => {
    const shopRoot = new URL(root.dataset.shopRoot || "/", location.href).pathname.replace(/\/?$/, "/");
    const customHandle = /^[a-z0-9][a-z0-9-]*$/.test(pageSettings.customPageHandle || "") ? pageSettings.customPageHandle : "";
    const customPage = pageSettings.source === "custom" && customHandle;
    const pageUrl = customPage ? `${shopRoot}pages/${customHandle}` : `${shopRoot}apps/product-comparison/wishlist`;
    root.dataset.pageUrl = pageUrl;
    const normalize = (value) => new URL(value, location.href).pathname.replace(/\/$/, "");
    if (!customPage || normalize(location.href) !== normalize(pageUrl) || document.querySelector("[data-pickwise-wishlist-page], [data-pickwise-wishlist-custom-renderer]")) return;
    const page = document.createElement("section");
    page.className = "page-width pickwise-wishlist-page pickwise-wishlist-page--custom";
    page.dataset.pickwiseWishlistPage = "";
    const mount = document.createElement("div");
    mount.className = "pickwise-wishlist-page-mount";
    mount.setAttribute("aria-live", "polite");
    page.append(mount);
    const container = document.querySelector("main#MainContent, #MainContent, main[role='main'], main") || document.body;
    container.append(page);
  };
  let analyticsSession;
  const analyticsSessionId = () => { try { const stored = JSON.parse(sessionStorage.getItem("pickwise-wishlist:analytics-session") || "null"); const now = Date.now(); analyticsSession = stored?.id && now - stored.updatedAt < 1_800_000 ? stored.id : crypto.randomUUID(); sessionStorage.setItem("pickwise-wishlist:analytics-session", JSON.stringify({ id: analyticsSession, updatedAt: now })); return analyticsSession; } catch { return analyticsSession ||= crypto.randomUUID(); } };
  const track = (eventType, item = {}) => { if (!state.root?.dataset.analyticsUrl || window.Shopify?.designMode) return; void (async () => { if (!window.Shopify?.customerPrivacy) await new Promise((resolve) => { const finish = () => resolve(); window.setTimeout(finish, 2000); try { window.Shopify?.loadFeatures?.([{ name: "consent-tracking-api", version: "0.1" }], finish); } catch { finish(); } }); if (!window.Shopify?.customerPrivacy?.analyticsProcessingAllowed()) return; const url = new URL(state.root.dataset.analyticsUrl, location.origin); if (url.origin !== location.origin) return; await fetch(url.href, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", keepalive: true, body: JSON.stringify({ eventId: crypto.randomUUID(), sessionId: analyticsSessionId(), eventType, productId: item.productId ? String(item.productId) : undefined, variantId: item.variantId ? String(item.variantId) : undefined, source: "wishlist" }) }); })().catch(() => {}); };
  const emit = (refresh = true) => { document.querySelectorAll("[data-pickwise-wishlist-count]").forEach((el) => { el.textContent = String(state.items.size); }); document.dispatchEvent(new CustomEvent("pickwise-wishlist:change", { detail: { count: state.items.size } })); if (refresh) document.dispatchEvent(new CustomEvent("pickwise-wishlist:refresh", { detail: { state } })); };
  const toggle = async (host) => { const id = String(host.dataset.productId); if (!/^\d+$/.test(id) || state.busy.has(id)) return; const item = { productId: id, variantId: host.dataset.variantId || null, addedAt: new Date().toISOString() }; const exists = state.items.has(key(id)); const previous = state.items.get(key(id)); if (!customerMode()) { if (!state.settings.general.allowGuests) return; exists ? state.items.delete(key(id)) : state.items.set(key(id), item); localWrite(state.root.dataset.shop); emit(); announce(exists ? state.settings.text.removedSuccessfully : state.settings.text.addedSuccessfully); track(exists ? "wishlist_removed" : "wishlist_added", item); return; } state.busy.add(id); exists ? state.items.delete(key(id)) : state.items.set(key(id), item); emit(); try { await request(endpoint(state.root, exists ? "remove" : "add"), { method: "POST", body: JSON.stringify({ productId: id, variantId: item.variantId }) }); announce(exists ? state.settings.text.removedSuccessfully : state.settings.text.addedSuccessfully); track(exists ? "wishlist_removed" : "wishlist_added", item); } catch (error) { exists ? state.items.set(key(id), previous) : state.items.delete(key(id)); emit(); announce(error instanceof Error ? error.message : "Wishlist could not be updated. Please try again."); } finally { state.busy.delete(id); } };
  const initialize = async (root) => {
    if (instances.has(root)) return;
    instances.add(root);
    state.root = root;
    // Settings already include the signed proxy's customer authentication result.
    // Start customer items alongside settings instead of waiting for a second session request.
    const itemsPromise = root.dataset.customer === "1"
      ? request(endpoint(root, "items")).then((value) => ({ value }), (error) => ({ error }))
      : null;
    try {
      const config = await request(endpoint(root, "settings"));
      if (!config.enabled) {
        state.settings = { enabled: false };
        document.querySelectorAll(".pickwise-wishlist-button").forEach((button) => button.remove());
        document.dispatchEvent(new CustomEvent("pickwise-wishlist:disabled"));
        return;
      }
      state.settings = config;
      state.settings.customerAuthenticated = Boolean(config.customerAuthenticated && config.general.allowCustomers);
      configurePageDestination(root, config.page);
      state.settingsReady = true;
      document.dispatchEvent(new CustomEvent("pickwise-wishlist:settings-ready", { detail: { state } }));
      if (state.settings.customerAuthenticated) {
        const result = await (itemsPromise || request(endpoint(root, "items")).then((value) => ({ value })));
        if (result.error) throw result.error;
        state.items = new Map((result.value.items || []).map((i) => [key(i.productId), i]));
        if (root.dataset.customer === "1" && config.general.mergeAfterLogin) {
          const guest = localRead(root.dataset.shop);
          if (guest.length) {
            const merged = await request(endpoint(root, "merge"), { method: "POST", body: JSON.stringify({ items: guest }) });
            state.items = new Map((merged.items || []).map((i) => [key(i.productId), i]));
            try { localStorage.removeItem(storageKey(root.dataset.shop)); } catch {}
          }
        }
      } else if (config.general.allowGuests) {
        state.items = new Map(localRead(root.dataset.shop).map((i) => [key(i.productId), i]));
      }
      state.ready = true;
      document.dispatchEvent(new CustomEvent("pickwise-wishlist:runtime-ready", { detail: { state, endpoint, request, key, toggle, track } }));
      // runtime-ready already renders the page; avoid fetching all products twice.
      emit(false);
    } catch { state.settings = null; }
  };
  const start = () => { document.querySelectorAll(ROOT).forEach(initialize); document.querySelectorAll("[data-pickwise-wishlist-product]").forEach((host) => { if (!host.dataset.productId) { const product = window.ShopifyAnalytics?.meta?.product; if (product?.id) host.dataset.productId = String(product.id); } }); document.addEventListener("change", (event) => { const input = event.target.closest('form[action*="/cart/add"] [name="id"], variant-selects [name="id"]'); if (!input) return; const product = document.querySelector("[data-pickwise-wishlist-product]"); if (product && input.value && /^\d+$/.test(input.value)) product.dataset.variantId = input.value; }); window.addEventListener("storage", (event) => { if (!state.root || event.key !== storageKey(state.root.dataset.shop)) return; state.items = new Map(localRead(state.root.dataset.shop).map((i) => [key(i.productId), i])); emit(); }); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();
})();
