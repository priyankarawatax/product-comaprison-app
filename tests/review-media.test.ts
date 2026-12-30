import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { parseUploadFiles, signUploadClaim, verifyUploadClaim, stageReviewMedia, createReviewMedia, hydrateReviewMedia, deleteReviewMedia, storedReviewMedia, ReviewMediaError } from "../app/reviews/media.server";

const identity = { shop: "test.myshopify.com", productId: "123", email: "customer@example.com" };
const claim = () => ({ ...identity, expires: Date.now() + 60_000, files: [{ resourceUrl: "https://upload.shopify.com/review-photo", kind: "IMAGE" as const }] });
const secret = (t: TestContext) => {
  const previous = process.env.SHOPIFY_API_SECRET;
  process.env.SHOPIFY_API_SECRET = "review-media-test-secret";
  t.after(() => { if (previous === undefined) delete process.env.SHOPIFY_API_SECRET; else process.env.SHOPIFY_API_SECRET = previous; });
};

test("review uploads allow supported photos and videos and generate private filenames", () => {
  const result = parseUploadFiles([{ mimeType: "image/jpeg", size: 1024, name: "customer-email.jpg" }, { mimeType: "video/mp4", size: 2048 }]);
  assert.deepEqual(result.map((file) => file.kind), ["IMAGE", "VIDEO"]);
  assert.match(result[0].name, /^review-[a-f0-9-]+\.jpg$/);
  assert.equal(result[1].mimeType, "video/mp4");
});
test("review uploads reject unsupported types, invalid sizes, too many files and oversized totals", () => {
  for (const files of [[], [{ mimeType: "image/svg+xml", size: 10 }], [{ mimeType: "__proto__", size: 10 }], [{ mimeType: "image/jpeg", size: 0 }], [{ mimeType: "image/png", size: 6 * 1024 * 1024 }], [{ mimeType: "video/mp4", size: 26 * 1024 * 1024 }], Array(6).fill({ mimeType: "image/jpeg", size: 10 }), Array(3).fill({ mimeType: "video/mp4", size: 20 * 1024 * 1024 })]) assert.throws(() => parseUploadFiles(files));
});
test("upload claims bind attachments to the shop, product and review email", (t) => {
  secret(t);
  const token = signUploadClaim(claim());
  assert.equal(verifyUploadClaim(token, identity).files[0].resourceUrl, claim().files[0].resourceUrl);
  for (const other of [{ ...identity, shop: "other.myshopify.com" }, { ...identity, productId: "456" }, { ...identity, email: "other@example.com" }]) assert.throws(() => verifyUploadClaim(token, other));
  assert.throws(() => verifyUploadClaim(`${token}x`, identity));
  assert.throws(() => verifyUploadClaim(signUploadClaim({ ...claim(), expires: Date.now() - 1 }), identity));
});
test("staged uploads include size and resource constraints and return signed attachment claims", async (t) => {
  secret(t);
  const result = await stageReviewMedia({ graphql: async (_query, options) => {
    const input = options?.variables?.input as Array<Record<string, unknown>>;
    assert.equal(input[0].resource, "VIDEO"); assert.equal(input[0].fileSize, "1024"); assert.equal(input[0].httpMethod, "POST");
    return Response.json({ data: { stagedUploadsCreate: { stagedTargets: [{ url: "https://upload.example", resourceUrl: "https://upload.example/video", parameters: [{ name: "key", value: "signed-key" }] }], userErrors: [] } } });
  } }, identity, parseUploadFiles([{ mimeType: "video/mp4", size: 1024 }]));
  assert.equal(result.targets[0].url, "https://upload.example");
  assert.equal(verifyUploadClaim(result.token, identity).files[0].kind, "VIDEO");
});
test("file creation uses server-issued staged source and preserves media IDs", async () => {
  const result = await createReviewMedia({ graphql: async (_query, options) => {
    const files = options?.variables?.files as Array<Record<string, unknown>>;
    assert.equal(files[0].originalSource, claim().files[0].resourceUrl);
    assert.equal(files[0].contentType, "IMAGE");
    return Response.json({ data: { fileCreate: { files: [{ id: "gid://shopify/MediaImage/1", fileStatus: "PROCESSING" }], userErrors: [] } } });
  } }, claim());
  assert.deepEqual(result, [{ fileId: "gid://shopify/MediaImage/1", kind: "IMAGE" }]);
});
test("only ready files hydrate; videos prefer MP4 and missing media leaves text reviews usable", async () => {
  const media = [{ fileId: "gid://shopify/MediaImage/1", kind: "IMAGE" }, { fileId: "gid://shopify/Video/2", kind: "VIDEO" }, { fileId: "gid://shopify/Video/3", kind: "VIDEO" }];
  const result = await hydrateReviewMedia({ graphql: async () => Response.json({ data: { nodes: [
    { id: media[0].fileId, fileStatus: "READY", image: { url: "https://cdn.shopify.com/photo.jpg" } },
    { id: media[1].fileId, fileStatus: "READY", sources: [{ mimeType: "application/x-mpegURL", url: "https://cdn.shopify.com/video.m3u8" }, { mimeType: "video/mp4", url: "https://cdn.shopify.com/video.mp4" }], preview: { image: { url: "https://cdn.shopify.com/poster.jpg" } } },
    { id: media[2].fileId, fileStatus: "PROCESSING" }, null,
  ] } }) }, [media]);
  assert.equal(result.size, 2); assert.equal(result.get(media[1].fileId)?.url, "https://cdn.shopify.com/video.mp4");
  assert.equal((await hydrateReviewMedia(undefined, [null])).size, 0);
  assert.deepEqual(storedReviewMedia([{ fileId: "gid://shopify/Product/123", kind: "IMAGE" }]), []);
});
test("text-only reviews never request file deletion; attached files delete by stored IDs", async () => {
  let calls = 0;
  const admin = { graphql: async (_query: string, options?: { variables?: Record<string, unknown> }) => {
    calls += 1; assert.deepEqual(options?.variables?.fileIds, ["gid://shopify/MediaImage/1"]);
    return Response.json({ data: { fileDelete: { deletedFileIds: ["gid://shopify/MediaImage/1"], userErrors: [] } } });
  } };
  await deleteReviewMedia(admin, []); assert.equal(calls, 0);
  await deleteReviewMedia(admin, [{ fileId: "gid://shopify/MediaImage/1", kind: "IMAGE" }]); assert.equal(calls, 1);
});

test("Shopify access-denied upload failures retain a specific error code and server details", async () => {
  for (const throws of [false, true]) {
    const errors = [{ message: "Access denied for stagedUploadsCreate. Required access: write_files.", extensions: { code: "ACCESS_DENIED" } }];
    const admin = { graphql: async () => {
      if (throws) throw Object.assign(new Error(errors[0].message), { body: { errors: { graphQLErrors: errors } } });
      return Response.json({ errors });
    } };
    await assert.rejects(stageReviewMedia(admin, identity, parseUploadFiles([{ mimeType: "image/png", size: 100 }])), (error) => {
      assert.ok(error instanceof ReviewMediaError);
      assert.equal(error.code, "REVIEW_MEDIA_PERMISSION_REQUIRED");
      assert.match(error.details[0], /write_files/);
      assert.doesNotMatch(error.message, /write_files/);
      return true;
    });
  }
});
test("Shopify upload validation and network failures are not misreported as missing permission", async () => {
  for (const admin of [
    { graphql: async () => Response.json({ data: { stagedUploadsCreate: { stagedTargets: [], userErrors: [{ message: "Invalid upload MIME type" }] } } }) },
    { graphql: async () => { throw new Error("Connection timed out"); } },
  ]) {
    await assert.rejects(stageReviewMedia(admin, identity, parseUploadFiles([{ mimeType: "image/png", size: 100 }])), (error) => {
      assert.ok(error instanceof ReviewMediaError);
      assert.equal(error.code, "REVIEW_MEDIA_PROVIDER_ERROR");
      assert.ok(error.details.length);
      return true;
    });
  }
});
