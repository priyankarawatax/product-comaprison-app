(() => {
  let state, endpoint, request, key, toggle;
  const heartMarkup =
    '<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M12 21s-7.2-4.35-9.33-8.43C.95 9.27 2.03 5.2 5.58 4.18 8.13 3.45 10.28 4.8 12 6.84c1.72-2.04 3.87-3.39 6.42-2.66 3.55 1.02 4.63 5.09 2.91 8.39C19.2 16.65 12 21 12 21Z"/></svg>';
  const setHeartState = (heart, filled) => {
    heart.dataset.filled = String(filled);
  };
  const updateButtons = () => {
    document
      .querySelectorAll("[data-pickwise-wishlist-product]")
      .forEach((host) => {
        const id = host.dataset.productId;
        const active = state.items.has(key(id));
        const button = host.querySelector("button");
        if (button) {
          button.setAttribute("aria-pressed", String(active));
          button.setAttribute(
            "aria-label",
            active
              ? state.settings.text.addedToWishlist
              : state.settings.text.addToWishlist,
          );
          const heart = button.querySelector("[data-heart]");
          if (heart)
            setHeartState(
              heart,
              active || state.settings.button.iconStyle === "filled",
            );
        }
      });
  };
  const makeButton = (host) => {
    if (host.querySelector(".pickwise-wishlist-button")) return;
    const productBlock = host.hasAttribute("data-pickwise-product-block");
    if (productBlock && !state.settings.general.showOnProductPages) return;
    const customer = state.root.dataset.customer === "1";
    if (
      customer
        ? !state.settings.general.allowCustomers
        : !state.settings.general.allowGuests
    )
      return;
    const b = state.settings.button;
    const active = state.items.has(key(host.dataset.productId));
    const button = document.createElement("button");
    button.type = "button";
    button.className = `pickwise-wishlist-button${b.type === "icon" ? " pickwise-wishlist-button--icon-only" : ""}`;
    button.dataset.pickwiseToggle = "";
    button.dataset.pickwiseDirectToggle = "";
    button.style.setProperty("--pwl-color", b.defaultIconColor);
    button.style.setProperty("--pwl-active", b.activeIconColor);
    button.style.setProperty(
      "--pwl-bg",
      b.type === "icon" ? b.iconBackgroundColor : b.backgroundColor,
    );
    button.style.setProperty("--pwl-border", b.borderColor);
    button.style.setProperty("--pwl-radius", `${b.borderRadius}px`);
    button.style.setProperty("--pwl-padding", `${b.padding}px`);
    button.style.color = b.type === "icon" ? b.defaultIconColor : b.textColor;
    if (b.type !== "text") {
      const heart = document.createElement("span");
      heart.dataset.heart = "";
      heart.style.setProperty("--pwl-heart-size", `${b.iconSize}px`);
      heart.setAttribute("aria-hidden", "true");
      heart.innerHTML = heartMarkup;
      setHeartState(heart, active || b.iconStyle === "filled");
      button.append(heart);
    }
    if (b.type !== "icon")
      button.append(document.createTextNode(state.settings.text.addToWishlist));
    else if (productBlock)
      button.append(document.createTextNode(active ? "Saved" : "Save"));
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute(
      "aria-label",
      active
        ? state.settings.text.addedToWishlist
        : state.settings.text.addToWishlist,
    );
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (/^\d+$/.test(host.dataset.productId || ""))
        void toggle(host).then(updateButtons);
      else host.dataset.pickwisePendingToggle = "1";
    });
    host.append(button);
  };
  const positionProductButton = (host) => {
    if (!host.hasAttribute("data-pickwise-product-block")) return;
    const buyButtons = document.querySelector(
      ".product-form__buttons, .mp-buy__buttons",
    );
    if (state.settings.button.type === "icon" && buyButtons) {
      if (buyButtons.nextElementSibling === host) return;
      host.classList.remove(
        "pickwise-wishlist-pdp-overlay",
        "pickwise-wishlist-pdp-before-buy",
      );
      host.classList.add("pickwise-wishlist-pdp-save");
      buyButtons.after(host);
      return;
    }
    const textButton = state.settings.button.type !== "icon";
    if (textButton) {
      if (!buyButtons || buyButtons.previousElementSibling === host) return;
      host.classList.remove(
        "pickwise-wishlist-pdp-overlay",
        "pickwise-wishlist-pdp-save",
      );
      host.classList.add("pickwise-wishlist-pdp-before-buy");
      buyButtons.before(host);
      return;
    }
    if (state.settings.button.productPosition !== "image_overlay") return;
    const media = document.querySelector(
      ".product__media-wrapper, .product__media-list",
    );
    if (!media || media.contains(host)) return;
    host.classList.remove(
      "pickwise-wishlist-pdp-before-buy",
      "pickwise-wishlist-pdp-save",
    );
    host.classList.add("pickwise-wishlist-pdp-overlay");
    media.style.position ||= "relative";
    media.append(host);
  };
  const placeCardButton = (host, card, media) => {
    const cardLink = card.closest('a[href*="/products/"]');
    const container = card.classList.contains("ilm-pcard")
      ? media
      : cardLink?.parentElement || card;
    if (state.settings.button.type === "icon") {
      container.style.position ||= "relative";
      // Isolate the full card: its stretched product link must stay below the heart.
      const layer = cardLink?.parentElement || card;
      container.classList.remove("pickwise-wishlist-card-layer");
      layer.style.position ||= "relative";
      layer.classList.add("pickwise-wishlist-card-layer");
      host.classList.add("pickwise-wishlist-card-icon-overlay");
      container.append(host);
    } else {
      const imageArea =
        card.querySelector(
          ":scope > .card-wrapper > .card > .card__inner, :scope > .card > .card__inner, :scope > .card__inner, :scope > .ilm-pcard__media",
        ) || media;
      imageArea.after(host);
      host.classList.add("pickwise-wishlist-card-below-image");
    }
  };
  const cardRoots = (scope) => {
    const cards = [
      ...scope.querySelectorAll(
        "li.grid__item, .product-grid li, .card-wrapper, .mc__item, .ilm-pcard",
      ),
    ];
    return cards.filter(
      (card) =>
        !cards.some((nested) => nested !== card && card.contains(nested)),
    );
  };
  const productLink = (card) =>
    card.closest('a[href*="/products/"]') ||
    card.querySelector('a[href*="/products/"]');
  const addCardButtons = (scope = document) => {
    if (!state.settings?.enabled || !state.settings.general.showOnProductCards)
      return;
    const cards = cardRoots(scope);
    cards.forEach((card) => {
      const link = productLink(card);
      const id =
        card.querySelector("[data-product-id]")?.dataset.productId ||
        link?.getAttribute("href")?.match(/products\/([^/?]+)/)?.[1];
      const productJson = card.querySelector("script[type='application/json']");
      let numeric = id;
      if (!numeric && productJson) {
        try {
          numeric = JSON.parse(productJson.textContent || "{}").id;
        } catch {}
      }
      if (!numeric || !/^\d+$/.test(String(numeric))) return;
      let host = card.querySelector("[data-pickwise-wishlist-product]");
      const media = card.querySelector(
        ".card__inner, .card__media, .ilm-pcard__media",
      );
      if (!media) return;
      if (!host) {
        host = document.createElement("span");
        host.className = "pickwise-wishlist-product";
        host.dataset.pickwiseWishlistProduct = "";
        host.dataset.productId = String(numeric);
      }
      placeCardButton(host, card, media);
      makeButton(host);
    });
  };
  const resolveCardHandles = async (scope = document) => {
    if (!state.settings?.enabled || !state.settings.general.showOnProductCards)
      return;
    const cards = cardRoots(scope);
    const unresolved = cards
      .map((card) => ({ card, link: productLink(card) }))
      .filter(
        ({ card, link }) =>
          link && !card.querySelector("[data-pickwise-wishlist-product]"),
      );
    const handles = [
      ...new Set(
        unresolved
          .map(
            ({ link }) =>
              link.getAttribute("href")?.match(/\/products\/([^/?#]+)/)?.[1],
          )
          .filter(Boolean),
      ),
    ];
    if (!handles.length) {
      addCardButtons(scope);
      return;
    }
    unresolved.forEach(({ card, link }) => {
      const handle = link
        .getAttribute("href")
        ?.match(/\/products\/([^/?#]+)/)?.[1];
      const media = card.querySelector(
        ".card__inner, .card__media, .ilm-pcard__media",
      );
      if (!handle || !media) return;
      let host = card.querySelector("[data-pickwise-wishlist-product]");
      if (!host) {
        host = document.createElement("span");
        host.className = "pickwise-wishlist-product";
        host.dataset.pickwiseWishlistProduct = "";
      }
      host.dataset.productHandle = handle;
      placeCardButton(host, card, media);
      makeButton(host);
    });
    try {
      const url = new URL(endpoint(state.root, "settings"), location.href);
      url.pathname = url.pathname.replace(/settings\/?$/, "products");
      url.searchParams.set("handles", handles.join(","));
      const result = await request(url.href);
      const products = new Map(
        (result.products || []).map((p) => [p.handle, p]),
      );
      unresolved.forEach(({ card, link }) => {
        const handle = link
          .getAttribute("href")
          ?.match(/\/products\/([^/?#]+)/)?.[1];
        const product = products.get(handle);
        if (!product?.id) return;
        const container =
          card.closest('a[href*=\"/products/\"]')?.parentElement || card;
        const host = container.querySelector(
          `[data-pickwise-wishlist-product][data-product-handle=\"${handle}\"]`,
        );
        if (!host) return;
        host.dataset.productId = String(product.id);
        host.dataset.variantId = String(product.variantId || "");
        if (host.dataset.pickwisePendingToggle === "1") {
          delete host.dataset.pickwisePendingToggle;
          void toggle(host).then(updateButtons);
        }
      });
      updateButtons();
    } catch {}
  };
  const mount = () => {
    if (!state?.ready) return;
    document
      .querySelectorAll("[data-pickwise-wishlist-product]")
      .forEach((host) => {
        makeButton(host);
        positionProductButton(host);
      });
    void resolveCardHandles();
    const customer = state.root.dataset.customer === "1";
    const canUseWishlist = customer
      ? state.settings.general.allowCustomers
      : state.settings.general.allowGuests;
    document.querySelectorAll("[data-pickwise-wishlist-nav]").forEach((nav) => {
      if (!canUseWishlist) {
        nav.remove();
        return;
      }
      nav.hidden = false;
      if (state.root.dataset.pageUrl) nav.href = state.root.dataset.pageUrl;
    });
    updateButtons();
  };
  const mountFloatingWishlist = () => {
    const customer = state.root.dataset.customer === "1";
    const allowed = customer
      ? state.settings.general.allowCustomers
      : state.settings.general.allowGuests;
    let link = document.querySelector(".pickwise-wishlist-floating");
    if (
      !state.settings.enabled ||
      !state.settings.general.floatingWishlist ||
      !allowed
    ) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement("a");
      link.className =
        "pickwise-wishlist-floating pickwise-wishlist-button pickwise-wishlist-button--icon-only";
      link.setAttribute("aria-label", "Open Wishlist");
      link.title = "Wishlist";
      const heart = document.createElement("span");
      heart.dataset.heart = "";
      heart.setAttribute("aria-hidden", "true");
      heart.textContent = "♡";
      link.append(heart);
      const count = document.createElement("span");
      count.className = "pickwise-wishlist-header-count";
      count.dataset.pickwiseWishlistCount = "";
      count.textContent = String(state.items.size);
      link.append(count);
      document.body.append(link);
    }
    const button = state.settings.button;
    link.href =
      state.root.dataset.pageUrl || "/apps/product-comparison/wishlist";
    link.style.setProperty("--pwl-color", button.defaultIconColor);
    link.style.setProperty("--pwl-bg", button.iconBackgroundColor);
    link.style.setProperty("--pwl-icon-size", `${button.iconSize}px`);
    link.dataset.position =
      state.settings.general.floatingWishlistPosition || "right";
  };
  const updateButtonLabels = () => {
    document
      .querySelectorAll(
        "[data-pickwise-wishlist-product] .pickwise-wishlist-button",
      )
      .forEach((button) => {
        const productBlock = button.closest("[data-pickwise-product-block]");
        if (state.settings.button.type === "icon" && !productBlock) return;
        const active = button.getAttribute("aria-pressed") === "true";
        const labelText =
          state.settings.button.type === "icon"
            ? active
              ? "Saved"
              : "Save"
            : active
              ? state.settings.text.removeFromWishlist
              : state.settings.text.addToWishlist;
        const label = button.lastChild;
        if (label?.nodeType === Node.TEXT_NODE) label.textContent = labelText;
      });
  };
  document.addEventListener("pickwise-wishlist:runtime-ready", (event) => {
    ({ state, endpoint, request, key, toggle } = event.detail);
    mount();
    mountFloatingWishlist();
  });
  document.addEventListener("pickwise-wishlist:refresh", () => {
    updateButtons();
    updateButtonLabels();
  });
  const observer = new MutationObserver((records) => {
    if (!state?.ready) return;
    for (const record of records) {
      if (record.type === "attributes") {
        updateButtonLabels();
        continue;
      }
      for (const node of record.addedNodes)
        if (node instanceof Element) resolveCardHandles(node);
    }
  });
  const start = () => {
    const roots = document.querySelectorAll("[data-pickwise-wishlist]");
    if (roots.length)
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-pressed"],
      });
    document.addEventListener(
      "click",
      (event) => {
        const target =
          event.target instanceof Element
            ? event.target.closest("[data-pickwise-toggle]")
            : null;
        if (!target || target.hasAttribute("data-pickwise-direct-toggle"))
          return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const host = target.closest("[data-pickwise-wishlist-product]");
        if (host) void toggle(host);
      },
      true,
    );
    document.addEventListener("change", (event) => {
      const input = event.target.closest(
        'form[action*="/cart/add"] [name="id"], variant-selects [name="id"]',
      );
      if (!input) return;
      const product = document.querySelector(
        "[data-pickwise-wishlist-product]",
      );
      if (product && input.value && /^\d+$/.test(input.value))
        product.dataset.variantId = input.value;
    });
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  document.addEventListener("shopify:section:load", (event) => {
    if (!state?.ready) return;
    event.target
      .querySelectorAll?.("[data-pickwise-product-block]")
      .forEach((host) => {
        makeButton(host);
        positionProductButton(host);
      });
    resolveCardHandles(event.target);
  });
})();
