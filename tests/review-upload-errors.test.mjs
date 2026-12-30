/* eslint-env node */
/* global globalThis */
import assert from "node:assert/strict";
import test from "node:test";
import { Buffer } from "node:buffer";
import process from "node:process";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["app/routes/proxy.reviews.ts"], bundle: true, write: false, platform: "node", format: "esm",
  plugins: [{ name: "review-route-fixtures", setup(builder) {
    builder.onResolve({ filter: /wishlist\/api\.server$/ }, () => ({ path: "api", namespace: "fixture" }));
    builder.onResolve({ filter: /reviews\/reviews\.server$/ }, () => ({ path: "reviews", namespace: "fixture" }));
    builder.onResolve({ filter: /billing\/entitlements\.server$/ }, () => ({ path: "plan", namespace: "fixture" }));
    builder.onResolve({ filter: /storage\.server$/ }, () => ({ path: "storage", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ loader: "js", contents: path === "api" ? `
      export const response = (status, body) => Response.json(body || {}, { status });
      export const verifiedProxyContext = async () => ({ shop: "test.myshopify.com", customerId: null, admin: { graphql: () => globalThis.reviewUploadFixture() } });
      export const limitedJson = (request) => request.json();
    ` : path === "plan" ? `export const getStorePlanAccess = async () => ({plan:"pro"});` : path === "storage" ? `
      export const prepareLocalReviewMedia = (files, origin) => globalThis.reviewUploadFixture(files, origin);
      export const commitLocalReviewMedia = () => [];
      export const deleteLocalReviewMedia = () => {};
      export const isLocalReviewMedia = () => false;
      export const localReviewMediaUrls = () => ({});
    ` : `
      export const approvedReviewPage = async () => ({});
      export const resolveReviewStore = async () => ({shop:"test.myshopify.com"});
      export const getProductReviewSettings = async () => ({requireLogin:false});
      export const reviewOriginAllowed = async () => true;
      export const reviewRateAllowed = () => true;
      export const parseReviewSubmission = (body) => ({data:body});
      export const validateReviewProduct = async () => ({title:"Product"});
      export const createPendingReview = async (input) => globalThis.reviewCreateFixture ? globalThis.reviewCreateFixture(input) : ({created:true,reviewId:"17"});
      export const finalizePendingReviewMedia = async (input) => { if(globalThis.reviewFinalizeFixture) await globalThis.reviewFinalizeFixture(input); };
    ` }));
  } }],
});
const { action } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
for (const configurationMissing of [true, false]) {
  test(`upload storage ${configurationMissing ? "configuration" : "filesystem"} error returns JSON 422 instead of a proxy 5xx`, async () => {
    globalThis.reviewUploadFixture = async () => {
      throw new Error(configurationMissing ? "Set REVIEW_MEDIA_DIR to a persistent directory" : "EACCES: write failed");
    };
    try {
      const request = new Request("https://test.example/proxy/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: "STAGE_MEDIA", productId: "123", email: "test@example.com", files: [{ mimeType: "image/png", size: 100 }] }) });
      const result = await action({ request });
      assert.equal(result.status, 422);
      assert.match(result.headers.get("Content-Type"), /application\/json/);
      const json = await result.json();
      assert.equal(json.success, false);
      assert.equal(json.code, "REVIEW_MEDIA_STORAGE_UNAVAILABLE");
      assert.equal(json.details, undefined, "raw provider details stay in server logs");
    } finally { delete globalThis.reviewUploadFixture; }
  });
}

test("early submission confirms only after saving the review and finalization never creates a second review", async (t) => {
  const previous = process.env.SHOPIFY_API_SECRET; process.env.SHOPIFY_API_SECRET = "early-review-route-test";
  t.after(() => { if (previous === undefined) delete process.env.SHOPIFY_API_SECRET; else process.env.SHOPIFY_API_SECRET = previous; delete globalThis.reviewUploadFixture; delete globalThis.reviewCreateFixture; delete globalThis.reviewFinalizeFixture; });
  const events = [];
  globalThis.reviewUploadFixture = async (files) => {
    events.push("prepare");
    return { expires: Date.now() + 60_000, files: [{ resourceUrl: "app-review/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.png", kind: "IMAGE", size: files[0].size, mimeType: files[0].mimeType }], targets: [{ url: "https://app.example/upload", method: "PUT" }] };
  };
  globalThis.reviewCreateFixture = async (input) => { events.push("save"); assert.equal(input.deferMedia, true); assert.equal(input.shop, "test.myshopify.com"); assert.ok(input.mediaToken); return { created: true, reviewId: "17" }; };
  const payload = { intent: "STAGE_MEDIA", submitEarly: true, productId: "123", email: "early@example.com", files: [{ mimeType: "image/png", size: 100 }] };
  const request = (body) => new Request("https://test.example/proxy/reviews", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://test.myshopify.com" }, body: JSON.stringify(body) });
  const initial = await action({ request: request(payload) });
  assert.equal(initial.status, 201); const result = await initial.json();
  assert.equal(result.success, true); assert.equal(result.reviewId, "17"); assert.equal(result.targets.length, 1);
  assert.deepEqual(events, ["prepare", "save"]);
  globalThis.reviewFinalizeFixture = async (input) => { events.push("complete"); assert.equal(input.reviewId, "17"); assert.equal(input.mediaToken, result.token); };
  const finalized = await action({ request: request({ ...payload, intent: "FINALIZE_MEDIA", reviewId: "17", mediaToken: result.token }) });
  assert.equal(finalized.status, 200); assert.deepEqual(events, ["prepare", "save", "complete"]);
  globalThis.reviewCreateFixture = async () => ({ created: false, reason: "Duplicate review" });
  const duplicate = await action({ request: request(payload) }); assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).success, undefined);
  globalThis.reviewCreateFixture = async () => { throw new Error("Database unavailable"); };
  const failed = await action({ request: request(payload) }); assert.equal(failed.status, 422); assert.equal((await failed.json()).success, false);
});
