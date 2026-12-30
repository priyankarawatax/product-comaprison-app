/* eslint-env node */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const setup = (t) => {
  const dom = new JSDOM(`<!doctype html><section data-pickwise-reviews data-endpoint="/reviews" data-product-id="123">
    <div data-review-list></div><p data-review-empty></p><button data-review-more hidden></button><p data-review-status></p><button data-review-open></button>
    <div data-review-panel hidden><form data-review-form><div data-review-step="review"><input type="radio" name="rating" value="4" checked><textarea name="body">A wonderful product to use.</textarea><button type="button" data-review-next></button></div>
    <div data-review-step="customer"><input name="name" value="Priyanka"><input name="email" value="user@example.com"><input name="website"><input type="file" data-review-files multiple><div data-review-previews></div><button type="button" data-review-back></button><button type="submit">Submit</button></div><p data-review-form-status></p></form></div></section>`, { url: "https://store.example/products/test", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.URL.createObjectURL = () => "blob:review-preview";
  dom.window.URL.revokeObjectURL = () => {};
  return dom.window;
};
const empty = { reviews: [], summary: { count: 0, average: 0 }, pagination: { hasMore: false }, settings: {} };

test("photo selection previews, uploads directly, attaches signed token, then clears after submission", async (t) => {
  const window = setup(t);
  const requests = [];
  window.fetch = async (url, options) => {
    if (!options?.method) return { ok: true, json: async () => empty };
    if (url === "https://upload.example") {
      assert.equal(options.credentials, "omit");
      assert.equal(options.body.get("file").name, "photo.jpg");
      assert.equal(options.body.get("key"), "upload-key");
      requests.push("direct-upload");
      return { ok: true };
    }
    const payload = JSON.parse(options.body);
    requests.push(payload);
    return { ok: true, json: async () => payload.intent === "STAGE_MEDIA"
      ? { token: "signed-token", targets: [{ url: "https://upload.example", parameters: [{ name: "key", value: "upload-key" }] }] }
      : { success: true, message: "Submitted for approval." } };
  };
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  await tick();
  const input = window.document.querySelector("[data-review-files]");
  Object.defineProperty(input, "files", { value: [new window.File(["image"], "photo.jpg", { type: "image/jpeg" })] });
  input.dispatchEvent(new window.Event("change"));
  assert.equal(window.document.querySelectorAll("[data-review-previews] img").length, 1);
  window.document.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
  await tick(); await tick();
  assert.equal(requests[0].intent, "STAGE_MEDIA");
  assert.equal(requests[0].files[0].mimeType, "image/jpeg");
  assert.equal(requests[1], "direct-upload");
  assert.equal(requests[2].mediaToken, "signed-token");
  assert.equal(requests[2].rating, 4);
  assert.equal(window.document.querySelector("[data-review-previews]").children.length, 0);
  assert.equal(input.disabled, false);
});
test("text-only reviews submit through the existing request without staging", async (t) => {
  const window = setup(t);
  const posted = [];
  window.fetch = async (_url, options) => {
    if (options?.method) posted.push(JSON.parse(options.body));
    return { ok: true, json: async () => options?.method ? { success: true, message: "Submitted" } : empty };
  };
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  window.document.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true })); await tick();
  assert.equal(posted.length, 1); assert.equal(posted[0].mediaToken, undefined); assert.equal(posted[0].rating, 4);
});

test("app storage uploads send raw files with signed PUT targets and keep the review flow", async (t) => {
  const window = setup(t);
  const requests = [];
  const selected = new window.File(["image"], "photo.png", { type: "image/png" });
  window.fetch = async (url, options) => {
    if (!options?.method) return { ok: true, json: async () => empty };
    if (url === "https://app.example/review-media/upload?token=signed") {
      assert.equal(options.method, "PUT"); assert.equal(options.credentials, "omit");
      assert.equal(options.headers["Content-Type"], "image/png");
      assert.equal(options.body, selected);
      requests.push("app-upload");
      return { ok: true };
    }
    const payload = JSON.parse(options.body); requests.push(payload);
    return { ok: true, json: async () => payload.intent === "STAGE_MEDIA"
      ? { token: "app-storage-token", targets: [{ url: "https://app.example/review-media/upload?token=signed", method: "PUT", headers: { "Content-Type": "image/png" } }] }
      : { success: true, message: "Submitted" } };
  };
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  const input = window.document.querySelector("[data-review-files]");
  Object.defineProperty(input, "files", { value: [selected] }); input.dispatchEvent(new window.Event("change"));
  window.document.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
  await tick(); await tick();
  assert.equal(requests[1], "app-upload"); assert.equal(requests[2].mediaToken, "app-storage-token");
  assert.equal(window.document.querySelector("[data-review-previews]").children.length, 0);
});
test("approved photos and video display without autoplay; unsupported file selections are rejected", async (t) => {
  const window = setup(t);
  window.fetch = async () => ({ ok: true, json: async () => ({ ...empty, summary: { count: 1, average: 5 }, reviews: [{ name: "Customer", rating: 5, body: "A wonderful product.", media: [{ kind: "IMAGE", url: "https://cdn.shopify.com/image.jpg" }, { kind: "VIDEO", url: "https://cdn.shopify.com/movie.mp4", previewUrl: "https://cdn.shopify.com/poster.jpg" }] }] }) });
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  assert.equal(window.document.querySelectorAll("[data-review-list] img").length, 1);
  const video = window.document.querySelector("[data-review-list] video");
  assert.equal(video.controls, true); assert.equal(video.autoplay, false); assert.equal(video.preload, "none");
  const input = window.document.querySelector("[data-review-files]");
  Object.defineProperty(input, "files", { value: [new window.File(["<svg/>"], "unsafe.svg", { type: "image/svg+xml" })] });
  input.dispatchEvent(new window.Event("change"));
  assert.equal(window.document.querySelector("[data-review-previews]").children.length, 0);
  assert.match(window.document.querySelector("[data-review-form-status]").textContent, /supported files/);
});

test("large photo and video use bounded chunk requests, retry a lost response and submit once", async (t) => {
  const window = setup(t);
  const chunkSize = 512 * 1024;
  const files = [new window.File([new Uint8Array(700000)], "photo.png", { type: "image/png" }), new window.File([new Uint8Array(1200000)], "video.mp4", { type: "video/mp4" })];
  const chunks = []; let submissions = 0; let lostResponse = false;
  window.fetch = async (url, options) => {
    if (!options?.method) return { ok: true, json: async () => empty };
    if (String(url).startsWith("https://app.example/review-media/upload")) {
      assert.equal(window.document.querySelector("[type=submit]").getAttribute("aria-busy"), "true");
      assert.equal(window.document.querySelector("[data-review-form-status]").textContent, "", "uploads show a button loader instead of progress messages");
      const request = new URL(url); const fileIndex = Number(request.searchParams.get("file")); const part = Number(request.searchParams.get("part"));
      assert.equal(options.method, "PUT"); assert.equal(options.credentials, "omit");
      assert.ok(options.body.size <= chunkSize);
      assert.equal(options.body.size, Math.min(chunkSize, files[fileIndex].size - part * chunkSize));
      chunks.push([fileIndex, part]);
      if (!lostResponse) { lostResponse = true; throw new TypeError("Failed to fetch"); }
      return { ok: true, status: 201 };
    }
    const payload = JSON.parse(options.body);
    if (payload.intent === "STAGE_MEDIA") return { ok: true, json: async () => ({ token: "chunked-token", targets: files.map((file, index) => ({ url: `https://app.example/review-media/upload?file=${index}`, method: "PUT", headers: { "Content-Type": file.type }, chunkSize })) }) };
    submissions += 1; assert.equal(payload.mediaToken, "chunked-token");
    return { ok: true, json: async () => ({ success: true, message: "Submitted" }) };
  };
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  const input = window.document.querySelector("[data-review-files]");
  Object.defineProperty(input, "files", { value: files }); input.dispatchEvent(new window.Event("change"));
  window.document.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
  await tick(); await tick();
  assert.deepEqual(chunks, [[0, 0], [0, 0], [0, 1], [1, 0], [1, 1], [1, 2]]);
  assert.equal(submissions, 1); assert.equal(window.document.querySelector("[data-review-previews]").children.length, 0);
  assert.match(window.document.querySelector("[data-review-form-status]").textContent, /submitted/i);
  assert.equal(window.document.querySelector("[type=submit]").hasAttribute("aria-busy"), false);
});

for (const fails of [false, true]) {
  test(`submit loader remains active until ${fails ? "error" : "saved review acknowledgement"}`, async (t) => {
    const window = setup(t);
    let finish;
    window.fetch = async (_url, options) => options?.method
      ? new Promise((resolve) => { finish = resolve; })
      : { ok: true, json: async () => empty };
    window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
    const form = window.document.querySelector("form"); const button = form.querySelector("[type=submit]"); const status = form.querySelector("[data-review-form-status]");
    status.textContent = "An earlier error";
    form.dispatchEvent(new window.Event("submit", { cancelable: true }));
    await tick();
    assert.equal(button.disabled, true); assert.equal(button.getAttribute("aria-busy"), "true"); assert.equal(status.textContent, "");
    finish({ ok: !fails, json: async () => fails ? { error: "Review could not be saved." } : { success: true, message: "Thank you for your review." } });
    await tick(); await tick();
    assert.equal(button.disabled, false); assert.equal(button.hasAttribute("aria-busy"), false);
    assert.equal(status.textContent, fails ? "Review could not be saved." : "Thank you for your review.");
  });
}

for (const uploadFails of [false, true]) {
  test(`saved review confirmation appears before background files ${uploadFails ? "fail" : "finish"}`, async (t) => {
    const window = setup(t); let releaseUpload; let finalizations = 0; let submissions = 0;
    const files = [new window.File(["image"], "photo.png", { type: "image/png" }), new window.File(["video"], "video.mp4", { type: "video/mp4" })];
    window.fetch = async (url, options) => {
      if (!options?.method) return { ok: true, json: async () => empty };
      if (url === "https://app.example/photo") return new Promise((resolve) => { releaseUpload = resolve; });
      if (url === "https://app.example/video") return { ok: true };
      const payload = JSON.parse(options.body);
      if (payload.intent === "STAGE_MEDIA") {
        submissions += 1; assert.equal(payload.submitEarly, true);
        return { ok: true, json: async () => ({ success: true, reviewId: "42", message: "Thank you! Your review has been submitted for approval.", token: "early-token", targets: [{ url: "https://app.example/photo", method: "PUT" }, { url: "https://app.example/video", method: "PUT" }] }) };
      }
      assert.equal(payload.intent, "FINALIZE_MEDIA"); assert.equal(payload.reviewId, "42"); assert.equal(payload.mediaToken, "early-token");
      finalizations += 1; return { ok: true, json: async () => ({ success: true }) };
    };
    window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
    const input = window.document.querySelector("[data-review-files]"); Object.defineProperty(input, "files", { value: files }); input.dispatchEvent(new window.Event("change"));
    const form = window.document.querySelector("form"); form.dispatchEvent(new window.Event("submit", { cancelable: true }));
    await tick(); await tick();
    const status = form.querySelector("[data-review-form-status]");
    assert.match(status.textContent, /submitted for approval/);
    assert.equal(form.querySelector('[data-review-step="review"]').hidden, true);
    assert.equal(form.querySelector('[data-review-step="customer"]').hidden, true);
    assert.equal(form.querySelectorAll("[data-review-previews] img, [data-review-previews] video").length, 0);
    assert.equal(form.querySelector("[type=submit]").hasAttribute("aria-busy"), false);
    assert.equal(finalizations, 0, "confirmation must not wait for media completion");
    form.dispatchEvent(new window.Event("submit", { cancelable: true })); await tick();
    assert.equal(submissions, 1, "background uploading must not create duplicate reviews");
    releaseUpload({ ok: !uploadFails, status: uploadFails ? 400 : 201 }); await tick(); await tick();
    assert.equal(finalizations, uploadFails ? 0 : 1);
    assert.match(status.textContent, uploadFails ? /review was saved, but its attachments/ : /submitted for approval/);
    assert.doesNotMatch(status.textContent, /Uploading|Preparing|%/);
  });
}

for (const failureAt of ["staging", "submission"]) {
  for (const status of [200, 503]) {
    test(`HTML ${status} at ${failureAt} shows a clear error and retains the review and photos`, async (t) => {
      const window = setup(t);
      window.fetch = async (url, options) => {
        if (!options?.method) return { ok: true, json: async () => empty };
        if (url === "https://upload.example") return { ok: true };
        const payload = JSON.parse(options.body);
        if (failureAt === "submission" && payload.intent === "STAGE_MEDIA") return { ok: true, json: async () => ({ token: "signed-token", targets: [{ url: "https://upload.example", parameters: [] }] }) };
        return { ok: status === 200, status, json: async () => { throw new SyntaxError("Unexpected token '<', '<!doctype' is not valid JSON"); } };
      };
      window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
      const input = window.document.querySelector("[data-review-files]");
      Object.defineProperty(input, "files", { value: [new window.File(["image"], "photo.jpg", { type: "image/jpeg" })] });
      input.dispatchEvent(new window.Event("change"));
      window.document.querySelector("textarea").value = "Please preserve my written review.";
      window.document.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
      await tick(); await tick();
      const message = window.document.querySelector("[data-review-form-status]").textContent;
      assert.match(message, /temporarily unavailable/);
      assert.doesNotMatch(message, /Unexpected token|doctype/);
      assert.equal(window.document.querySelector("textarea").value, "Please preserve my written review.");
      assert.equal(window.document.querySelectorAll("[data-review-previews] img").length, 1);
      assert.equal(window.document.querySelector("[type=submit]").disabled, false);
      assert.equal(input.disabled, false);
    });
  }
}

test("processing video refresh bypasses cache and preserves loaded review pages and existing players", async (t) => {
  const window = setup(t);
  const timers = [];
  const setTimeout = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay, ...args) => delay === 5000 ? (timers.push(callback), timers.length) : setTimeout(callback, delay, ...args);
  let secondPageRequests = 0;
  const review = (id, media, mediaPending = false) => ({ id, name: "Customer", rating: 5, body: "A wonderful product.", media, mediaPending });
  window.fetch = async (url) => {
    const page = new URL(url, window.location.href).searchParams.get("page");
    if (page === "2") secondPageRequests += 1;
    return { ok: true, json: async () => ({ ...empty, summary: { count: 2, average: 5 }, pagination: { hasMore: page !== "2" }, reviews: page === "2"
      ? [review("2", secondPageRequests > 1 ? [{ kind: "VIDEO", url: "https://cdn.shopify.com/new.mp4" }] : [], secondPageRequests === 1)]
      : [review("1", [{ kind: "VIDEO", url: "https://cdn.shopify.com/first.mp4" }])] }) };
  };
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  const firstCard = window.document.querySelector(".pickwise-review-card");
  const firstPlayer = firstCard.querySelector("video");
  window.document.querySelector("[data-review-more]").click(); await tick();
  const secondCard = window.document.querySelectorAll(".pickwise-review-card")[1];
  assert.equal(secondCard.querySelector("video"), null);
  assert.equal(timers.length, 1);
  await timers.shift()(); await tick();
  assert.equal(secondPageRequests, 2, "processing response must not remain permanently cached");
  assert.equal(window.document.querySelectorAll(".pickwise-review-card").length, 2);
  assert.equal(window.document.querySelector(".pickwise-review-card"), firstCard);
  assert.equal(firstCard.querySelector("video"), firstPlayer, "existing player must retain playback state");
  assert.equal(secondCard.querySelector("video").src, "https://cdn.shopify.com/new.mp4");
  assert.equal(timers.length, 0, "polling stops once the pending video is ready");
});

test("only one video can be selected and replacing it after removal works", async (t) => {
  const window = setup(t);
  window.fetch = async () => ({ ok: true, json: async () => empty });
  window.eval(script); window.document.dispatchEvent(new window.Event("DOMContentLoaded")); await tick();
  const input = window.document.querySelector("[data-review-files]");
  let files = [new window.File(["video"], "first.mp4", { type: "video/mp4" })];
  Object.defineProperty(input, "files", { get: () => files });
  input.dispatchEvent(new window.Event("change"));
  assert.equal(window.document.querySelectorAll("[data-review-previews] video").length, 1);
  files = [new window.File(["video"], "second.mp4", { type: "video/mp4" })];
  input.dispatchEvent(new window.Event("change"));
  assert.match(window.document.querySelector("[data-review-form-status]").textContent, /at most 1 video/);
  assert.equal(window.document.querySelectorAll("[data-review-previews] video").length, 1);
  window.document.querySelector("[data-review-previews] button").click();
  assert.equal(window.document.querySelectorAll("[data-review-previews] video").length, 0);
  input.dispatchEvent(new window.Event("change"));
  assert.equal(window.document.querySelectorAll("[data-review-previews] video").length, 1);
  assert.equal(window.document.querySelector("[data-review-form-status]").textContent, "");
});
