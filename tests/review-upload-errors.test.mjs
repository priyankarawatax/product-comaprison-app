/* eslint-env node */
/* global globalThis */
import assert from "node:assert/strict";
import test from "node:test";
import { Buffer } from "node:buffer";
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
      export const prepareLocalReviewMedia = () => globalThis.reviewUploadFixture();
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
      export const createPendingReview = async () => ({created:true});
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
