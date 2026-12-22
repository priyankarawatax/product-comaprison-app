(() => {
  const cache = new Map();
  const stars = (rating) => `${"★".repeat(Math.round(rating))}${"☆".repeat(5 - Math.round(rating))}`;
  const reviewUrl = (endpoint, productId, page = 1) => {
    const url = new URL(endpoint, location.href);
    url.searchParams.set("productId", productId);
    url.searchParams.set("page", String(page));
    return url.href;
  };
  const load = (endpoint, productId, page = 1) => {
    const key = `${endpoint}:${productId}:${page}`;
    if (!cache.has(key)) cache.set(key, fetch(reviewUrl(endpoint, productId, page), { headers: { Accept: "application/json" }, credentials: "same-origin" }).then((response) => { if (!response.ok) throw new Error("Reviews unavailable"); return response.json(); }));
    return cache.get(key);
  };
  const createReview = (review) => {
    const article = document.createElement("article");
    article.className = "pickwise-review-card";
    const starRow = document.createElement("div");
    starRow.className = "pickwise-review-card__stars";
    starRow.setAttribute("aria-label", `${review.rating} out of 5 stars`);
    starRow.textContent = stars(review.rating);
    const quote = document.createElement("blockquote");
    quote.textContent = review.body;
    const meta = document.createElement("p");
    meta.className = "pickwise-review-card__meta";
    const date = new Date(review.createdAt);
    meta.textContent = `${review.name}, verified buyer · ${Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString()}`.replace(/ · $/, "");
    article.append(starRow, quote, meta);
    return article;
  };
  const updateSummary = (root, summary) => {
    const starText = stars(summary.average || 0);
    root.querySelectorAll("[data-review-summary-stars], [data-rating-stars]").forEach((element) => { element.textContent = starText; });
    const average = root.querySelector("[data-review-average]");
    if (average) average.textContent = summary.count ? `${summary.average} average rating from ${summary.count} ${summary.count === 1 ? "review" : "reviews"}` : "No reviews yet";
    const compact = root.querySelector("[data-rating-text]");
    if (compact) compact.textContent = summary.count ? `${summary.average} (${summary.count} ${summary.count === 1 ? "review" : "reviews"})` : "No reviews yet";
  };
  const initSummary = async (root) => {
    try { updateSummary(root, (await load(root.dataset.endpoint, root.dataset.productId)).summary); }
    catch { root.querySelector("[data-rating-text]").textContent = "Reviews unavailable"; }
  };
  const initReviews = async (root) => {
    root.id = "pickwise-product-reviews";
    const list = root.querySelector("[data-review-list]");
    const empty = root.querySelector("[data-review-empty]");
    const more = root.querySelector("[data-review-more]");
    const status = root.querySelector("[data-review-status]");
    const dialog = root.querySelector("[data-review-dialog]");
    const form = root.querySelector("[data-review-form]");
    let page = 1;
    const render = async (append = false) => {
      status.textContent = append ? "Loading more reviews…" : "Loading reviews…";
      try {
        const result = await load(root.dataset.endpoint, root.dataset.productId, page);
        updateSummary(root, result.summary);
        if (!append) list.replaceChildren();
        result.reviews.forEach((review) => list.append(createReview(review)));
        empty.hidden = result.summary.count > 0;
        more.hidden = !result.pagination.hasMore;
        status.textContent = "";
      } catch { status.textContent = "Reviews could not be loaded. Please refresh the page."; }
    };
    root.querySelector("[data-review-open]").addEventListener("click", () => dialog.showModal());
    root.querySelector("[data-review-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    more.addEventListener("click", () => { page += 1; void render(true); });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector("[type=submit]");
      const formStatus = form.querySelector("[data-review-form-status]");
      const values = new FormData(form);
      submit.disabled = true;
      formStatus.textContent = "Submitting review…";
      try {
        const response = await fetch(root.dataset.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, credentials: "same-origin", body: JSON.stringify({ productId: root.dataset.productId, rating: Number(values.get("rating")), body: values.get("body"), name: values.get("name"), email: values.get("email"), website: values.get("website") }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Review could not be submitted.");
        formStatus.textContent = result.message;
        form.reset();
        setTimeout(() => dialog.close(), 1800);
      } catch (error) { formStatus.textContent = error instanceof Error ? error.message : "Review could not be submitted."; }
      finally { submit.disabled = false; }
    });
    await render();
  };
  const start = () => {
    document.querySelectorAll("[data-pickwise-rating-summary]").forEach((root) => { if (!root.dataset.ready) { root.dataset.ready = "true"; void initSummary(root); } });
    document.querySelectorAll("[data-pickwise-reviews]").forEach((root) => { if (!root.dataset.ready) { root.dataset.ready = "true"; void initReviews(root); } });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true }); else start();
  document.addEventListener("shopify:section:load", start);
})();
