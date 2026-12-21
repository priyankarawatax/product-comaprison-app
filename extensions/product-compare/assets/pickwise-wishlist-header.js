(() => {
  let wishlistState = null;
  const canUseWishlist = () => {
    if (!wishlistState?.ready || !wishlistState.settings?.enabled) return false;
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
    }
    if (!link.classList.contains("pickwise-wishlist-header-link")) {
      link.replaceChildren();
      const heart = document.createElement("span");
      heart.className = "pickwise-wishlist-header-heart";
      heart.setAttribute("aria-hidden", "true");
      heart.innerHTML = '<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z"/></svg>';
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
  document.addEventListener("pickwise-wishlist:runtime-ready", (event) => { wishlistState = event.detail.state; addHeaderLink(); });
  document.addEventListener("pickwise-wishlist:change", addHeaderLink);
  document.addEventListener("pickwise-wishlist:disabled", () => { wishlistState = null; removeHeaderLink(); });
  const observer = new MutationObserver(addHeaderLink);
  if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true });
  addHeaderLink();
})();
