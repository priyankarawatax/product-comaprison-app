/* eslint-env node */
import assert from "node:assert/strict";
import test from "node:test";
import db from "../app/db.server.ts";
import { signUploadClaim } from "../app/reviews/media.server.ts";
import { createPendingReview, approvedReviewPage, defaultProductReviewSettings, parseReviewSubmission } from "../app/reviews/reviews.server.ts";
import { deleteReviewWithAttachments } from "../app/reviews/delete.server.ts";

const shop = "test.myshopify.com";
const submission = { productId: "123", name: "Customer", email: "customer@example.com", rating: 4, body: "A wonderful product to use.", website: "" };
const stub = (t, target, method, implementation) => { const original = target[method]; target[method] = implementation; t.after(() => { target[method] = original; }); };

test("media reviews remain pending and keep file references alongside the existing rating", async (t) => {
  const previous = process.env.SHOPIFY_API_SECRET;
  process.env.SHOPIFY_API_SECRET = "review-media-test-secret";
  t.after(() => { if (previous === undefined) delete process.env.SHOPIFY_API_SECRET; else process.env.SHOPIFY_API_SECRET = previous; });
  stub(t, db.productReview, "findFirst", async () => null);
  let saved;
  stub(t, db.productReview, "create", async (args) => { saved = args.data; return { id: 1n }; });
  const token = signUploadClaim({ shop, productId: "123", email: submission.email, expires: Date.now() + 60_000, files: [{ resourceUrl: "https://staged.shopify.com/file", kind: "IMAGE" }] });
  const result = await createPendingReview({ shop, customerId: null, submission, productTitle: "Product", mediaToken: token, admin: { graphql: async () => Response.json({ data: { fileCreate: { files: [{ id: "gid://shopify/MediaImage/1", fileStatus: "PROCESSING" }], userErrors: [] } } }) } });
  assert.equal(result.created, true); assert.equal(saved.status, "PENDING"); assert.equal(saved.rating, 4);
  assert.deepEqual(saved.media, [{ fileId: "gid://shopify/MediaImage/1", kind: "IMAGE" }]);
});
test("duplicate review returns before creating attachment files", async (t) => {
  stub(t, db.productReview, "findFirst", async () => ({ id: 1n }));
  const result = await createPendingReview({ shop, customerId: null, submission, productTitle: "Product", mediaToken: "unused", admin: { graphql: async () => { throw new Error("Should not create files for a duplicate review"); } } });
  assert.equal(result.created, false);
});
test("public reviews only select approved rows and hydrate their attachments", async (t) => {
  stub(t, db.productReview, "findMany", async (args) => {
    assert.equal(args.where.status, "APPROVED"); assert.equal(args.where.shop, shop);
    return [{ id: 1n, reviewerName: "Customer", rating: 5, body: "Great product.", createdAt: new Date(), media: [{ fileId: "gid://shopify/MediaImage/1", kind: "IMAGE" }] }];
  });
  stub(t, db.productReview, "aggregate", async () => ({ _count: { _all: 1 }, _avg: { rating: 5 } }));
  stub(t, db.productReviewSettings, "findUnique", async () => defaultProductReviewSettings);
  const page = await approvedReviewPage(shop, "123", 1, { graphql: async () => Response.json({ data: { nodes: [{ id: "gid://shopify/MediaImage/1", fileStatus: "READY", image: { url: "https://cdn.shopify.com/photo.jpg" } }] } }) });
  assert.equal(page.reviews[0].media[0].url, "https://cdn.shopify.com/photo.jpg"); assert.equal(page.summary.count, 1);
});

test("review text enforces 10–2,000 characters without silently truncating longer reviews", () => {
  assert.equal(parseReviewSubmission({ ...submission, body: "x".repeat(2000) }).data.body.length, 2000);
  assert.equal(parseReviewSubmission({ ...submission, body: "x".repeat(9) }).data, undefined);
  assert.match(parseReviewSubmission({ ...submission, body: "x".repeat(2001) }).error, /2,000 characters/);
});
test("deletion only targets the chosen review's unshared files and removes the row last", async (t) => {
  const shared = "gid://shopify/MediaImage/1", own = "gid://shopify/Video/2";
  const events = [];
  stub(t, db.productReview, "findFirst", async (args) => {
    assert.deepEqual(args.where, { id: 7n, shop });
    return { media: [{ fileId: shared, kind: "IMAGE" }, { fileId: own, kind: "VIDEO" }] };
  });
  stub(t, db.productReview, "findMany", async (args) => {
    assert.equal(args.where.shop, shop); assert.deepEqual(args.where.id, { not: 7n });
    return [{ media: [{ fileId: shared, kind: "IMAGE" }, { fileId: "gid://shopify/MediaImage/3", kind: "IMAGE" }] }];
  });
  stub(t, db.productReview, "deleteMany", async (args) => { assert.deepEqual(args.where, { id: 7n, shop }); events.push("delete-row"); return { count: 1 }; });
  await deleteReviewWithAttachments(shop, 7n, { graphql: async (query, options) => {
    if (query.includes("ReviewFilesToDelete")) { assert.deepEqual(options.variables.ids, [own]); events.push("check-file"); return Response.json({ data: { nodes: [{ id: own }] } }); }
    assert.deepEqual(options.variables.fileIds, [own]); events.push("delete-file");
    return Response.json({ data: { fileDelete: { deletedFileIds: [own], userErrors: [] } } });
  } });
  assert.deepEqual(events, ["check-file", "delete-file", "delete-row"]);
});
test("failed Shopify deletion preserves the review and its attachment references", async (t) => {
  const fileId = "gid://shopify/MediaImage/1";
  stub(t, db.productReview, "findFirst", async () => ({ media: [{ fileId, kind: "IMAGE" }] }));
  stub(t, db.productReview, "findMany", async () => []);
  let deleted = false;
  stub(t, db.productReview, "deleteMany", async () => { deleted = true; return { count: 1 }; });
  await assert.rejects(deleteReviewWithAttachments(shop, 7n, { graphql: async (query) => query.includes("ReviewFilesToDelete")
    ? Response.json({ data: { nodes: [{ id: fileId }] } })
    : Response.json({ data: { fileDelete: { deletedFileIds: [], userErrors: [{ message: "Access denied" }] } } }) }), /could not be deleted/);
  assert.equal(deleted, false);
});
test("a review outside the current shop never triggers file or row deletion", async (t) => {
  stub(t, db.productReview, "findFirst", async () => null);
  stub(t, db.productReview, "deleteMany", async () => { throw new Error("must not delete"); });
  await deleteReviewWithAttachments(shop, 9n, { graphql: async () => { throw new Error("must not call Shopify"); } });
});
test("text-only review deletion does not call the Files API", async (t) => {
  stub(t, db.productReview, "findFirst", async () => ({ media: null }));
  stub(t, db.productReview, "findMany", async () => { throw new Error("must not check shared files"); });
  let deleted = false;
  stub(t, db.productReview, "deleteMany", async () => { deleted = true; return { count: 1 }; });
  await deleteReviewWithAttachments(shop, 9n, { graphql: async () => { throw new Error("must not call Shopify"); } });
  assert.equal(deleted, true);
});
