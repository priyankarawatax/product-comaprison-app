(() => {
  let wishlistState = null;
  let wishlistRequest;
  const prefetchProducts = () => {
    if (!wishlistState?.ready || !wishlistRequest || !wishlistState.items.size) return;
    // Match the first page's product request so it can be reused after navigation.
    const destination = new URL(wishlistState.root.dataset.pageUrl, location.href);
    if (!/\/apps\/product-comparison\/wishlist\/?$/.test(destination.pathname)) return;
    const url = new URL(wishlistState.root.dataset.settingsUrl, location.href);
    url.pathname = url.pathname.replace(/settings\/?$/, "products");
    url.searchParams.set("ids", [...wishlistState.items.keys()].slice(0, 16).join(","));
    void wishlistRequest(url.href).catch(() => {});
  };
  const canUseWishlist = () => {
    if (!(wishlistState?.ready || wishlistState?.settingsReady) || !wishlistState.settings?.enabled) return false;
    return wishlistState.root.dataset.customer === "1"
      ? wishlistState.settings.general.allowCustomers
      : wishlistState.settings.general.allowGuests;
  };
  const removeHeaderLink = () => document.querySelectorAll("[data-pickwise-wishlist-nav]").forEach((link) => link.remove());
  const addHeaderLink = () => {
    const root = document.querySelector("[data-pickwise-wishlist]");
    if (!root || !wishlistState) return;
    if (!canUseWishlist()) { removeHeaderLink(); return; }
    let link = document.querySelector("[data-pickwise-wishlist-nav]");
    const shopRoot = new URL(root.dataset.shopRoot || "/", location.href).pathname;
    const selectedUrl = root.dataset.pageUrl;
    const pageUrl = selectedUrl && new URL(selectedUrl, location.href).pathname !== shopRoot
      ? selectedUrl
      : `${shopRoot.replace(/\/$/, "")}/pages/wishlist`;
    const account = document.querySelector("header .header__icon--account, header a[href*='/account'], header a[href*='/cart']");
    const icons = document.querySelector("header .header__icons, .header__icons, header .hdr-icons, .hdr-icons, header [data-header-icons], header .header-actions") || account?.parentElement;
    if (!icons) return;

    const oldItem = link?.closest("li");
    if (!link) {
      link = document.createElement("a");
      link.dataset.pickwiseWishlistNav = "";
      link.addEventListener("pointerenter", prefetchProducts);
      link.addEventListener("focus", prefetchProducts);
    }
    if (!link.classList.contains("pickwise-wishlist-header-link")) {
      link.replaceChildren();
      const heart = document.createElement("span");
      heart.className = "pickwise-wishlist-header-heart";
      heart.setAttribute("aria-hidden", "true");
      heart.innerHTML = '<svg viewBox="0 0 261 234" focusable="false" aria-hidden="true"><path d="M252.2,60.1c-5.4-18.4-18.4-33.7-35.5-42.2-13.8-6.8-29.2-8.6-44.3-5.8-16.7,3-31.5,11.8-41.8,25.2-7-8.9-15.8-15.9-26.1-20.4-17.8-7.8-38.1-8.1-56.1-.8-16.3,6.8-29.3,19.4-36.5,35.5-5.8,12.9-7.2,27-4.9,40.9,3.4,20.1,13.5,38,26.1,53.8,16.1,20.5,41.7,42.7,63.4,57l14.7,9.7,14.3,8.7c3.1,1.9,6.6,2,9.9,0,39.8-23,87.4-58.6,108.7-100C254,102.6,258.4,80.9,252.2,60.1ZM230.4,109.7c-7,15.3-18.4,29.3-30.1,41.3-19.8,20.4-45.4,38.5-69.7,53.1l-15.1-9.4c-13.1-8.5-25.6-17.6-37.5-27.7-9.4-7.9-18-16.3-26-25.5-15.4-17.7-29.1-39.8-28.2-64,.3-9.9,3.5-19.3,9.2-27.3,10.2-14.2,26.6-22.4,44.2-21.7,15.1.6,29.3,6.9,38.7,18.8,2.7,3.5,4.4,7.3,6.5,11.2,1.7,3.2,5,5.5,8.7,5.3,3.4-.3,6.5-2.6,7.9-5.8,4.7-10.8,12.6-19.2,23.3-24.3,8.2-3.8,17-5.5,26.1-5.1,17.7.7,33.6,10.5,42.4,25.9C240.6,71.6,238.4,92.1,230.4,109.7Z"/></svg>';
      link.append(heart);
    }
    let count = link.querySelector("[data-pickwise-wishlist-count]");
    if (!count) {
      count = document.createElement("span");
      count.className = "pickwise-wishlist-header-count";
      count.dataset.pickwiseWishlistCount = "";
      link.append(count);
    }
    const currentCount = String(wishlistState.items.size);
    count.hidden = !wishlistState.ready;
    if (count.textContent !== currentCount) count.textContent = currentCount;
    link.href = pageUrl;
    link.hidden = false;
    link.classList.add("header__icon", "link", "focus-inset", "pickwise-wishlist-header-link");
    link.setAttribute("aria-label", "Wishlist");
    link.title = "Wishlist";
    const children = [...icons.children];
    const findTarget = (selector) => children.find((child) => child.matches(selector) || child.querySelector(selector));
    const target = findTarget(".header__icon--account, a[href*='/account']")
      || findTarget("#cart-icon-bubble, a[href*='/cart']");
    if (link.parentElement === icons && (!target || link.nextElementSibling === target)) return;
    icons.insertBefore(link, target || null);
    if (oldItem && !oldItem.contains(link) && !oldItem.children.length) oldItem.remove();
  };
  document.addEventListener("pickwise-wishlist:settings-ready", (event) => { wishlistState = event.detail.state; addHeaderLink(); });
  document.addEventListener("pickwise-wishlist:runtime-ready", (event) => { wishlistState = event.detail.state; wishlistRequest = event.detail.request; addHeaderLink(); });
  document.addEventListener("pickwise-wishlist:change", addHeaderLink);
  document.addEventListener("pickwise-wishlist:disabled", () => { wishlistState = null; removeHeaderLink(); });
  const observer = new MutationObserver(addHeaderLink);
  if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true });
  addHeaderLink();
})();
