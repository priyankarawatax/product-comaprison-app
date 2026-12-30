(() => {
  const cache = new Map();
  const readReviewJson = async (response, message) => {
    const payload = await response.json().catch(() => null);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(message);
    return payload;
  };
  const starPath = "M540.3 892 303.7 1036.6c-18.5 11.4-37.9 16.6-59.4 12.6-45.5-10-69.8-54.3-59.2-99.1L249 680 35.3 495.5c-19.8-17.1-28.3-42.6-25.7-67.6 6.1-39.4 37.7-65.2 76.8-68.3l274.1-21.8L471.3 72.2c11.1-26.6 38.8-41.2 66.4-42.7 32.8-.7 60.6 17.5 73.1 47.4l108.6 260.8 283.3 23.3c38.1 3.2 65.3 36.3 68.1 72.5.8 26.3-10 48.4-29.6 65.3l-210.3 181 64.9 278c9.4 40-17.3 79.5-55.4 90.5-19.7 4.3-38.1 2.1-55.9-6.9L540.3 892Z";
  const stars = (rating) => `${"★".repeat(Math.round(rating))}${"☆".repeat(5 - Math.round(rating))}`;
  const renderRatingStars = (element, rating) => {
    const rounded = Math.round(rating || 0);
    element.replaceChildren(...Array.from({ length: 5 }, (_, index) => {
      const star = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      star.className = `pickwise-rating-summary__star${index < rounded ? "" : " pickwise-rating-summary__star--empty"}`;
      star.setAttribute("viewBox", "0 0 1080 1080");
      star.setAttribute("focusable", "false");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "currentColor");
      path.setAttribute("d", starPath);
      star.append(path);
      return star;
    }));
  };
  const reviewUrl = (endpoint, productId, page = 1) => {
    const url = new URL(endpoint, location.href);
    url.searchParams.set("productId", productId);
    url.searchParams.set("page", String(page));
    return url.href;
  };
  const load = (endpoint, productId, page = 1) => {
    const key = `${endpoint}:${productId}:${page}`;
    if (!cache.has(key)) cache.set(key, fetch(reviewUrl(endpoint, productId, page), { headers: { Accept: "application/json" }, credentials: "same-origin" }).then((response) => { if (!response.ok) throw new Error("Reviews unavailable"); return response.json(); }).then((result) => {
      if (result.reviews?.some((review) => review.mediaPending)) cache.delete(key);
      return result;
    }));
    return cache.get(key);
  };
  const createReview = (review, settings) => {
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
    const metaParts = [];
    if (settings.showCustomerName) metaParts.push(review.name);
    if (settings.showVerifiedBadge) metaParts.push("verified buyer");
    if (settings.showDate) {
      const date = new Date(review.createdAt);
      if (!Number.isNaN(date.getTime())) metaParts.push(date.toLocaleDateString());
    }
    meta.textContent = metaParts.join(" · ");
    article.append(starRow, quote);
    if (metaParts.length) article.append(meta);
    if (Array.isArray(review.media) && review.media.length) {
      const gallery = document.createElement("div");
      gallery.className = "pickwise-reviews__media";
      for (const item of review.media) {
        if (!/^https:\/\//.test(item.url || "")) continue;
        if (item.kind === "VIDEO") {
          const video = document.createElement("video");
          video.src = item.url; video.controls = true; video.preload = "none"; video.playsInline = true;
          if (/^https:\/\//.test(item.previewUrl || "")) video.poster = item.previewUrl;
          video.setAttribute("aria-label", "Customer review video");
          gallery.append(video);
        } else if (item.kind === "IMAGE") {
          const link = document.createElement("a"); link.href = item.url; link.target = "_blank"; link.rel = "noopener noreferrer";
          const image = document.createElement("img"); image.src = item.url; image.alt = "Customer review photo"; image.loading = "lazy";
          link.append(image); gallery.append(link);
        }
      }
      article.append(gallery);
    }
    return article;
  };
  const updateSummary = (root, summary) => {
    const starText = stars(summary.average || 0);
    root.querySelectorAll("[data-review-summary-stars]").forEach((element) => { element.textContent = starText; });
    root.querySelectorAll("[data-rating-stars]").forEach((element) => { renderRatingStars(element, summary.average); });
    const average = root.querySelector("[data-review-average]");
    if (average) average.textContent = summary.count ? `${Number(summary.average).toFixed(1)} / 5.0 - ${summary.count}` : "No reviews yet";
    const compact = root.querySelector("[data-rating-text]");
    if (compact) compact.textContent = summary.count ? `${summary.average} (${summary.count} ${summary.count === 1 ? "review" : "reviews"})` : "No reviews yet";
  };
  const applyHeading = (root, value) => {
    const heading = root.querySelector("[data-review-heading]");
    if (!heading) return;
    const text = typeof value === "string" && value.trim() ? value.trim() : "WHAT DO CUSTOMERS SAY ABOUT THIS PRODUCT?";
    const marker = "CUSTOMERS SAY";
    const index = text.toUpperCase().indexOf(marker);
    if (index < 0) {
      heading.textContent = text;
      return;
    }
    const highlighted = document.createElement("span");
    highlighted.textContent = text.slice(index, index + marker.length);
    heading.replaceChildren(document.createTextNode(text.slice(0, index)), highlighted, document.createElement("br"), document.createTextNode(text.slice(index + marker.length).trimStart()));
  };
  const applySettings = (root, settings) => {
    const starColor = /^#[0-9a-f]{6}$/i.test(settings?.starColor || "") ? settings.starColor : "#FBA92A";
    const backgroundColor = /^#[0-9a-f]{6}$/i.test(settings?.backgroundColor || "") ? settings.backgroundColor : "#0B1028";
    const textColor = /^#[0-9a-f]{6}$/i.test(settings?.textColor || "") ? settings.textColor : "#FFFFFF";
    const paddingVertical = Number.isInteger(settings?.paddingVertical) && settings.paddingVertical >= 0 && settings.paddingVertical <= 160 ? settings.paddingVertical : 80;
    const paddingHorizontal = Number.isInteger(settings?.paddingHorizontal) && settings.paddingHorizontal >= 0 && settings.paddingHorizontal <= 160 ? settings.paddingHorizontal : 24;
    const starSize = Number.isInteger(settings?.starSize) && settings.starSize >= 12 && settings.starSize <= 48 ? settings.starSize : 16;
    const writeButtonFontSize = Number.isInteger(settings?.writeButtonFontSize) && settings.writeButtonFontSize >= 10 && settings.writeButtonFontSize <= 24 ? settings.writeButtonFontSize : 13;
    root.style.setProperty("--pr-accent", starColor);
    root.style.setProperty("--pr-bg", backgroundColor);
    root.style.setProperty("--pr-text", textColor);
    root.style.setProperty("--pr-padding-y", `${paddingVertical}px`);
    root.style.setProperty("--pr-padding-x", `${paddingHorizontal}px`);
    root.style.setProperty("--pr-star-size", `${starSize}px`);
    root.style.setProperty("--pr-write-size", `${writeButtonFontSize}px`);
    applyHeading(root, settings?.reviewHeading);
  };
  const initSummary = async (root) => {
    root.addEventListener("click", (event) => {
      const reviews = document.querySelector("[data-pickwise-reviews]");
      if (!reviews) return;
      event.preventDefault();
      reviews.scrollIntoView({ behavior: "smooth", block: "start" });
      if (reviews.id) history.replaceState(null, "", `#${reviews.id}`);
    });
    try { const result = await load(root.dataset.endpoint, root.dataset.productId); applySettings(root, result.settings); updateSummary(root, result.summary); }
    catch { root.querySelector("[data-rating-text]").textContent = "Reviews unavailable"; }
  };
  const initReviews = async (root) => {
    const list = root.querySelector("[data-review-list]");
    const empty = root.querySelector("[data-review-empty]");
    const more = root.querySelector("[data-review-more]");
    const status = root.querySelector("[data-review-status]");
    const panel = root.querySelector("[data-review-panel]");
    const openButton = root.querySelector("[data-review-open]");
    const form = root.querySelector("[data-review-form]");
    if (root.dataset.themeEditorPreview === "true") {
      applySettings(root, { starColor: "#FBA92A", backgroundColor: "#0B1028", textColor: "#FFFFFF", paddingVertical: 80, paddingHorizontal: 24, reviewHeading: "WHAT DO CUSTOMERS SAY ABOUT THIS PRODUCT?", starSize: 16, writeButtonFontSize: 13 });
      empty.hidden = true;
      more.hidden = true;
      status.textContent = "Preview reviews are shown only in the theme editor.";
      openButton.addEventListener("click", () => { status.textContent = "The review form is available on the live storefront."; });
      return;
    }
    const reviewStep = form.querySelector('[data-review-step="review"]');
    const customerStep = form.querySelector('[data-review-step="customer"]');
    const showStep = (step) => {
      const showCustomer = step === "customer";
      reviewStep.hidden = showCustomer;
      customerStep.hidden = !showCustomer;
      const message = form.querySelector("[data-review-form-status]");
      if (message) {
        if (showCustomer) customerStep.insertBefore(message, customerStep.querySelector(".pickwise-reviews__customer-actions"));
        else reviewStep.after(message);
      }
      (showCustomer ? form.querySelector('input[name="name"]') : form.querySelector('input[name="rating"]'))?.focus();
    };
    let reviewSettings = { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: false, starColor: "#FBA92A", backgroundColor: "#0B1028", textColor: "#FFFFFF", paddingVertical: 80, paddingHorizontal: 24, reviewHeading: "WHAT DO CUSTOMERS SAY ABOUT THIS PRODUCT?", starSize: 16, writeButtonFontSize: 13 };
    let page = 1;
    const reviewCards = new Map();
    const pendingVideoPages = new Map();
    let videoTimer = null, videoRefreshAttempts = 0;
    const scheduleVideoRefresh = () => {
      if (videoTimer || !pendingVideoPages.size || videoRefreshAttempts >= 12) return;
      videoTimer = window.setTimeout(async () => {
        if (!root.isConnected) { videoTimer = null; return; }
        videoRefreshAttempts += 1;
        for (const reviewPage of new Set(pendingVideoPages.values())) {
          try {
            const result = await load(root.dataset.endpoint, root.dataset.productId, reviewPage);
            for (const [id, savedPage] of pendingVideoPages) if (savedPage === reviewPage) pendingVideoPages.delete(id);
            for (const review of result.reviews || []) {
              const card = reviewCards.get(review.id);
              if (!card?.isConnected) continue;
              if (review.mediaPending) pendingVideoPages.set(review.id, reviewPage);
              const freshGallery = createReview(review, reviewSettings).querySelector(".pickwise-reviews__media");
              if (!freshGallery) continue;
              const gallery = card.querySelector(".pickwise-reviews__media");
              if (!gallery) card.append(freshGallery);
              else for (const video of freshGallery.querySelectorAll("video")) {
                if (![...gallery.querySelectorAll("video")].some((existing) => existing.src === video.src)) gallery.append(video);
              }
            }
          } catch { cache.delete(`${root.dataset.endpoint}:${root.dataset.productId}:${reviewPage}`); }
        }
        videoTimer = null;
        scheduleVideoRefresh();
      }, 5000);
    };
    const render = async (append = false) => {
      status.textContent = append ? "Loading more reviews…" : "Loading reviews…";
      try {
        const result = await load(root.dataset.endpoint, root.dataset.productId, page);
        reviewSettings = { ...reviewSettings, ...(result.settings || {}) };
        applySettings(root, reviewSettings);
        updateSummary(root, result.summary);
        if (!append) { list.replaceChildren(); reviewCards.clear(); pendingVideoPages.clear(); }
        result.reviews.forEach((review) => {
          const card = createReview(review, reviewSettings);
          reviewCards.set(review.id, card);
          if (review.mediaPending) pendingVideoPages.set(review.id, page);
          list.append(card);
        });
        scheduleVideoRefresh();
        empty.hidden = result.summary.count > 0;
        more.hidden = result.summary.count === 0 || result.reviews.length === 0 || !result.pagination.hasMore;
        status.textContent = "";
      } catch { status.textContent = "Reviews could not be loaded. Please refresh the page."; }
    };
    openButton.addEventListener("click", async () => {
      try {
        const result = await load(root.dataset.endpoint, root.dataset.productId);
        reviewSettings = { ...reviewSettings, ...(result.settings || {}) };
      } catch (error) { void error; }
      if (reviewSettings.requireLogin && root.dataset.customerLoggedIn !== "true") {
        location.href = root.dataset.loginUrl;
        return;
      }
      const opening = panel.hidden;
      panel.hidden = !opening;
      openButton.setAttribute("aria-expanded", String(opening));
      if (opening) {
        panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        form.querySelector("[data-review-form-status]").textContent = "";
        showStep("review");
      }
    });
    form.querySelector("[data-review-next]").addEventListener("click", () => {
      const rating = form.querySelector('input[name="rating"]:checked');
      const description = form.querySelector('textarea[name="body"]');
      if (!rating) {
        form.querySelector('input[name="rating"]')?.reportValidity();
        return;
      }
      if (!description.reportValidity()) return;
      showStep("customer");
    });
    form.querySelector("[data-review-back]").addEventListener("click", () => showStep("review"));
    more.addEventListener("click", () => { page += 1; void render(true); });
    const fileInput = form.querySelector("[data-review-files]");
    const previews = form.querySelector("[data-review-previews]");
    const fileLabel = form.querySelector("[data-review-file-label]");
    let selectedFiles = [];
    let uploading = false;
    const updateFileLabel = () => { if (fileLabel) fileLabel.textContent = selectedFiles.length ? `${selectedFiles.length} ${selectedFiles.length === 1 ? "file" : "files"} selected` : "Add photos / video"; };
    const clearPreviews = () => { for (const item of selectedFiles) URL.revokeObjectURL(item.preview); selectedFiles = []; previews?.replaceChildren(); updateFileLabel(); };
    const renderPreviews = () => {
      updateFileLabel();
      if (!previews) return;
      previews.replaceChildren();
      selectedFiles.forEach((item, index) => {
        const figure = document.createElement("figure");
        const preview = document.createElement(item.file.type.startsWith("video/") ? "video" : "img");
        preview.src = item.preview;
        if (preview.tagName === "VIDEO") { preview.controls = true; preview.preload = "metadata"; preview.playsInline = true; }
        else preview.alt = item.file.name;
        const remove = document.createElement("button"); remove.type = "button"; remove.className = "pickwise-reviews__media-remove";
        remove.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="m4 4 8 8M12 4l-8 8"/></svg>';
        remove.setAttribute("aria-label", `Remove ${item.file.name}`);
        remove.addEventListener("click", () => { if (uploading) return; URL.revokeObjectURL(item.preview); selectedFiles.splice(index, 1); renderPreviews(); });
        figure.append(preview, remove); previews.append(figure);
      });
    };
    fileInput?.addEventListener("change", () => {
      const files = [...selectedFiles.map((item) => item.file), ...fileInput.files];
      const allowed = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]);
      const invalid = files.length > 5 || files.filter((file) => file.type.startsWith("video/")).length > 1 || files.some((file) => !allowed.has(file.type) || !file.size || file.size > (file.type.startsWith("video/") ? 25 : 5) * 1024 * 1024) || files.reduce((total, file) => total + file.size, 0) > 50 * 1024 * 1024;
      if (invalid) form.querySelector("[data-review-form-status]").textContent = "Choose up to 5 supported files, including at most 1 video: photos up to 5 MB, video up to 25 MB, and 50 MB total.";
      else {
        for (const file of fileInput.files) selectedFiles.push({ file, preview: URL.createObjectURL(file) });
        form.querySelector("[data-review-form-status]").textContent = "";
        renderPreviews();
      }
      fileInput.value = "";
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector("[type=submit]");
      const formStatus = form.querySelector("[data-review-form-status]");
      const values = new FormData(form);
      if (uploading) return;
      uploading = true;
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      if (fileInput) fileInput.disabled = true;
      formStatus.textContent = "";
      const filesToUpload = selectedFiles.map((item) => item.file);
      let accepted = false;
      const showSubmitted = (message) => {
        accepted = true;
        form.reset();
        clearPreviews();
        showStep("review");
        reviewStep.hidden = true;
        formStatus.textContent = message || "Thank you! Your review has been submitted for approval.";
        submit.removeAttribute("aria-busy");
      };
      try {
        const payload = { productId: root.dataset.productId, rating: Number(values.get("rating")), body: values.get("body"), name: values.get("name"), email: values.get("email"), website: values.get("website") };
        if (filesToUpload.length) {
          const stagedResponse = await fetch(root.dataset.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...payload, intent: "STAGE_MEDIA", submitEarly: true, files: filesToUpload.map((file) => ({ mimeType: file.type, size: file.size })) }) });
          const staged = await readReviewJson(stagedResponse, "Attachments could not be uploaded because the review service is temporarily unavailable. Your review and selected files have been kept. Please try again later.");
          if (!stagedResponse.ok || staged.targets?.length !== filesToUpload.length || typeof staged.token !== "string" || !staged.token) throw new Error(staged.error || "Attachments could not be uploaded.");
          if (staged.success === true && staged.reviewId) showSubmitted(staged.message);
          for (const [index, target] of staged.targets.entries()) {
            const file = filesToUpload[index];
            if (target.method === "PUT" && Number.isInteger(target.chunkSize) && target.chunkSize > 0 && file.size > target.chunkSize) {
              const parts = Math.ceil(file.size / target.chunkSize);
              for (let part = 0; part < parts; part += 1) {
                const url = new URL(target.url, location.href);
                url.searchParams.set("part", String(part));
                const chunk = file.slice(part * target.chunkSize, Math.min((part + 1) * target.chunkSize, file.size), file.type);
                let uploaded;
                for (let attempt = 0; attempt < 2; attempt += 1) {
                  try {
                    uploaded = await fetch(url.href, { method: "PUT", headers: target.headers || {}, credentials: "omit", body: chunk });
                    if (uploaded.status >= 500 && attempt === 0) continue;
                    break;
                  } catch {
                    if (attempt === 1) throw new Error("The attachment upload was interrupted. Your review and selected files have been kept. Please try again.");
                  }
                }
                if (!uploaded?.ok) throw new Error(uploaded?.status === 413 ? "The server rejected an attachment upload part. Please contact the store." : "An attachment could not be uploaded. Please try again.");
              }
              continue;
            }
            let upload = filesToUpload[index];
            if (target.method !== "PUT") {
              // Support an older backend while the app and extension roll out.
              upload = new FormData();
              for (const parameter of target.parameters || []) upload.append(parameter.name, parameter.value);
              upload.append("file", filesToUpload[index]);
            }
            const uploaded = await fetch(target.url, { method: target.method || "POST", headers: target.headers || {}, credentials: "omit", body: upload });
            if (!uploaded.ok) throw new Error("An attachment could not be uploaded. Please try again.");
          }
          payload.mediaToken = staged.token;
          if (accepted) { payload.intent = "FINALIZE_MEDIA"; payload.reviewId = String(staged.reviewId); }
        }
        const response = await fetch(root.dataset.endpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, credentials: "same-origin", body: JSON.stringify(payload) });
        const result = await readReviewJson(response, "The review service is temporarily unavailable. Your review and selected files have been kept. Please try again later.");
        if (!response.ok || result.success !== true) throw new Error(result.error || "Review could not be submitted.");
        if (!accepted) showSubmitted(result.message);
      } catch (error) { formStatus.textContent = accepted ? "Your review was saved, but its attachments could not be saved. Please contact the store." : error instanceof Error ? error.message : "Review could not be submitted."; }
      finally { uploading = false; submit.disabled = false; submit.removeAttribute("aria-busy"); if (fileInput) fileInput.disabled = false; }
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
