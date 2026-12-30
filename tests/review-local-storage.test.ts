import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { stageReviewMedia, parseUploadFiles, verifyUploadClaim, createReviewMedia, hydrateReviewMedia, deleteReviewMedia, storedReviewMedia } from "../app/reviews/media.server";
import { cleanupStagedReviewMedia, readStoragePermit, receiveLocalReviewMedia, serveLocalReviewMedia, REVIEW_UPLOAD_CHUNK_SIZE } from "../app/reviews/storage.server";
import db from "../app/db.server";
import { createPendingReview, finalizePendingReviewMedia } from "../app/reviews/reviews.server";
import { deleteReviewWithAttachments } from "../app/reviews/delete.server";
import { createStaticHandler } from "react-router";
import { action as uploadAction, loader as uploadLoader } from "../app/routes/review-media.upload";

const identity = { shop: "test.myshopify.com", productId: "123", email: "customer@example.com" };
const noShopify = { graphql: async (): Promise<Response> => { throw new Error("New media must never use Shopify Files"); } };
const photo = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082", "hex");
async function setup(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), "pickwise-review-"));
  const previous = { REVIEW_MEDIA_DIR: process.env.REVIEW_MEDIA_DIR, SHOPIFY_APP_URL: process.env.SHOPIFY_APP_URL, SHOPIFY_API_SECRET: process.env.SHOPIFY_API_SECRET };
  Object.assign(process.env, { REVIEW_MEDIA_DIR: directory, SHOPIFY_APP_URL: "https://app.example", SHOPIFY_API_SECRET: "local-review-test-secret" });
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(directory, { recursive: true, force: true });
  });
  const stage = (mimeType = "image/png", bytes = photo) => stageReviewMedia(noShopify, identity, parseUploadFiles([{ mimeType, size: bytes.length }]), "https://store.example");
  return { directory, stage };
}
function uploadRequest(url: string, bytes = photo, origin = "https://store.example", mimeType = "image/png") {
  return new Request(url, { method: "PUT", headers: { Origin: origin, "Content-Type": mimeType }, body: bytes });
}
const stub = (t: TestContext, target: object, method: string, implementation: unknown) => {
  const record = target as Record<string, unknown>; const previous = record[method]; record[method] = implementation;
  t.after(() => { record[method] = previous; });
};

test("photo uploads stay private until submission, hydrate for display/download and delete independently", async (t) => {
  const { directory, stage } = await setup(t);
  const staged = await stage(); const target = staged.targets[0];
  const claim = verifyUploadClaim(staged.token, identity);
  const permit = readStoragePermit(new URL(target.url).searchParams.get("token")!);
  assert.equal(permit.purpose, "upload");
  assert.equal((await serveLocalReviewMedia(new Request(target.url))).status, 403, "upload permits cannot read staged files");
  assert.equal((await receiveLocalReviewMedia(uploadRequest(target.url))).status, 201);
  const media = await createReviewMedia(noShopify, claim);
  assert.deepEqual(storedReviewMedia(media), media);
  assert.equal((await readdir(path.join(directory, "files"))).length, 1);
  const hydrated = await hydrateReviewMedia(noShopify, [media]);
  const file = hydrated.get(media[0].fileId)!;
  const displayed = await serveLocalReviewMedia(new Request(file.url!));
  assert.equal(displayed.status, 200);
  assert.equal(displayed.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await displayed.arrayBuffer()), photo);
  const downloaded = await serveLocalReviewMedia(new Request(file.downloadUrl!));
  assert.match(downloaded.headers.get("Content-Disposition")!, /^attachment;/);
  await downloaded.arrayBuffer();
  await assert.rejects(createReviewMedia(noShopify, claim), /could not be saved/, "submission cannot replay the same staged files");
  await deleteReviewMedia(noShopify, media);
  assert.equal((await serveLocalReviewMedia(new Request(file.url!))).status, 404);
  await deleteReviewMedia(noShopify, media); // Idempotent retry.
});

test("CORS is restricted to the approved origin; uploaded files cannot be overwritten", async (t) => {
  const { stage } = await setup(t); const { targets } = await stage(); const url = targets[0].url;
  const preflight = await receiveLocalReviewMedia(new Request(url, { method: "OPTIONS", headers: { Origin: "https://store.example" } }));
  assert.equal(preflight.status, 204); assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "https://store.example");
  const handler = createStaticHandler([{ id: "upload", path: "/review-media/upload", loader: uploadLoader, action: uploadAction }]);
  const routed = await handler.queryRoute(new Request(url, { method: "OPTIONS", headers: { Origin: "https://store.example" } }));
  assert.ok(routed instanceof Response); assert.equal(routed.status, 204, "real resource routing must accept browser preflight");
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url, photo, "https://other.example"))).status, 403);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url))).status, 201);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url))).status, 409);
  const tampered = new URL(url); tampered.searchParams.set("token", `${tampered.searchParams.get("token")}x`);
  await assert.rejects(receiveLocalReviewMedia(uploadRequest(tampered.href)), /expired or is invalid/);
});

test("server enforces signed byte limits, MIME and actual file signature, retaining no rejected upload", async (t) => {
  const { stage } = await setup(t); const { targets } = await stage(); const url = targets[0].url;
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url, photo, "https://store.example", "text/html"))).status, 400);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url, Buffer.concat([photo, Buffer.from("too big")])))).status, 400);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url, Buffer.alloc(photo.length)))).status, 400);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url, photo.subarray(0, 20)))).status, 400);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(url))).status, 201);
});

test("video serving supports seeking, suffix ranges, HEAD and invalid ranges", async (t) => {
  const { stage } = await setup(t);
  const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42"), Buffer.alloc(100)]);
  const staged = await stage("video/mp4", video);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url, video, "https://store.example", "video/mp4"))).status, 201);
  const media = await createReviewMedia(noShopify, verifyUploadClaim(staged.token, identity));
  const file = (await hydrateReviewMedia(undefined, [media])).get(media[0].fileId)!;
  const ranged = await serveLocalReviewMedia(new Request(file.url!, { headers: { Range: "bytes=4-11" } }));
  assert.equal(ranged.status, 206); assert.equal(await ranged.text(), "ftypmp42");
  assert.equal(ranged.headers.get("Content-Range"), `bytes 4-11/${video.length}`);
  const tail = await serveLocalReviewMedia(new Request(file.url!, { headers: { Range: "bytes=-10" } }));
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  assert.equal((await serveLocalReviewMedia(new Request(file.url!, { headers: { Range: "bytes=999-" } }))).status, 416);
  const head = await serveLocalReviewMedia(new Request(file.url!, { method: "HEAD" }));
  assert.equal(head.headers.get("Content-Length"), String(video.length)); assert.equal(await head.text(), "");
});

test("abandoned upload cleanup leaves committed media intact", async (t) => {
  const { stage } = await setup(t);
  const staged = await stage(); await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url));
  const media = await createReviewMedia(noShopify, verifyUploadClaim(staged.token, identity));
  const abandoned = await stage(); await receiveLocalReviewMedia(uploadRequest(abandoned.targets[0].url));
  await cleanupStagedReviewMedia(Date.now() + 25 * 60 * 60_000);
  await assert.rejects(createReviewMedia(noShopify, verifyUploadClaim(abandoned.token, identity)), /could not be saved/);
  assert.equal((await hydrateReviewMedia(undefined, [media])).size, 1);
});

test("submission saves local references as pending and deleting that review removes only its own server file", async (t) => {
  const { directory, stage } = await setup(t);
  const staged = await stage(); await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url));
  const other = await stage(); await receiveLocalReviewMedia(uploadRequest(other.targets[0].url));
  const otherMedia = await createReviewMedia(noShopify, verifyUploadClaim(other.token, identity));
  const submission = { ...identity, name: "Customer", rating: 4, body: "A wonderful product to use.", website: "" };
  let saved: { media: Array<{ fileId: string; kind: "IMAGE" | "VIDEO" }>; status: string; rating: number };
  stub(t, db.productReview, "findFirst", async () => null);
  stub(t, db.productReview, "create", async (args: { data: typeof saved }) => { saved = args.data; return { id: 7n }; });
  assert.equal((await createPendingReview({ shop: identity.shop, customerId: null, submission, productTitle: "Product", admin: noShopify, mediaToken: staged.token })).created, true);
  assert.equal(saved!.status, "PENDING"); assert.equal(saved!.rating, 4);
  const own = (await hydrateReviewMedia(undefined, [saved!.media])).get(saved!.media[0].fileId)!;
  stub(t, db.productReview, "findFirst", async () => ({ media: saved.media }));
  stub(t, db.productReview, "findMany", async () => []);
  stub(t, db.productReview, "deleteMany", async () => { assert.equal((await serveLocalReviewMedia(new Request(own.url!))).status, 404); return { count: 1 }; });
  await deleteReviewWithAttachments(identity.shop, 7n, noShopify);
  assert.equal((await hydrateReviewMedia(undefined, [otherMedia])).size, 1);
  assert.ok(await stat(directory));
});

test("large photo plus video upload below a 1 MB proxy cap and assemble byte-for-byte", async (t) => {
  await setup(t);
  const image = Buffer.concat([photo, Buffer.alloc(2 * 1024 * 1024, 0x13)]);
  const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42"), Buffer.alloc(25 * 1024 * 1024 - 12, 0x42)]);
  const staged = await stageReviewMedia(noShopify, identity, parseUploadFiles([{ mimeType: "image/png", size: image.length }, { mimeType: "video/mp4", size: video.length }]), "https://store.example");
  const contents = [image, video];
  for (const [index, target] of staged.targets.entries()) {
    assert.equal(target.chunkSize, REVIEW_UPLOAD_CHUNK_SIZE);
    const data = contents[index];
    for (let start = 0, part = 0; start < data.length; start += target.chunkSize, part += 1) {
      const url = new URL(target.url); url.searchParams.set("part", String(part));
      const bytes = data.subarray(start, start + target.chunkSize);
      assert.ok(bytes.length < 1024 * 1024, "every HTTP body fits under the proxy cap");
      assert.equal((await receiveLocalReviewMedia(uploadRequest(url.href, bytes, "https://store.example", target.headers["Content-Type"]))).status, 201);
      if (part === 0) assert.equal((await receiveLocalReviewMedia(uploadRequest(url.href, bytes, "https://store.example", target.headers["Content-Type"]))).status, 204, "lost chunk responses can be retried without overwriting");
    }
    const last = new URL(target.url); last.searchParams.set("part", String(Math.ceil(data.length / target.chunkSize) - 1));
    assert.equal((await receiveLocalReviewMedia(uploadRequest(last.href, data.subarray(Math.floor((data.length - 1) / target.chunkSize) * target.chunkSize), "https://store.example", target.headers["Content-Type"]))).status, 201);
  }
  const media = await createReviewMedia(noShopify, verifyUploadClaim(staged.token, identity));
  const hydrated = await hydrateReviewMedia(undefined, [media]);
  assert.equal(hydrated.size, 2);
  for (const [index, item] of media.entries()) {
    const result = await serveLocalReviewMedia(new Request(hydrated.get(item.fileId)!.url!));
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), contents[index]);
  }
  await deleteReviewMedia(noShopify, media);
});

test("chunk indexes and sizes cannot change signed limits; missing chunks never commit", async (t) => {
  const { stage } = await setup(t);
  const image = Buffer.concat([photo, Buffer.alloc(REVIEW_UPLOAD_CHUNK_SIZE + 100)]);
  const staged = await stage("image/png", image);
  const target = staged.targets[0];
  assert.equal((await receiveLocalReviewMedia(uploadRequest(target.url, image))).status, 413, "large single requests require chunking");
  for (const part of ["-1", "01", "1.5", "2", "999999", ""]) {
    const url = new URL(target.url); url.searchParams.set("part", part);
    assert.equal((await receiveLocalReviewMedia(uploadRequest(url.href, photo))).status, 400);
  }
  const first = new URL(target.url); first.searchParams.set("part", "0");
  assert.equal((await receiveLocalReviewMedia(uploadRequest(first.href, image.subarray(0, REVIEW_UPLOAD_CHUNK_SIZE + 1)))).status, 400);
  const last = new URL(target.url); last.searchParams.set("part", "1");
  assert.equal((await receiveLocalReviewMedia(uploadRequest(last.href, image.subarray(REVIEW_UPLOAD_CHUNK_SIZE)))).status, 409, "last part cannot hide a missing first part");
  await assert.rejects(createReviewMedia(noShopify, verifyUploadClaim(staged.token, identity)), /could not be saved/);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(first.href, image.subarray(0, REVIEW_UPLOAD_CHUNK_SIZE)))).status, 201);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(last.href, image.subarray(REVIEW_UPLOAD_CHUNK_SIZE)))).status, 201);
  const media = await createReviewMedia(noShopify, verifyUploadClaim(staged.token, identity));
  assert.equal((await hydrateReviewMedia(undefined, [media])).size, 1);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(last.href, image.subarray(REVIEW_UPLOAD_CHUNK_SIZE)))).status, 409, "a consumed upload must not be assembled again");
});

test("review is saved before attachments arrive, and background completion is bound to that saved review", async (t) => {
  const { stage } = await setup(t);
  const staged = await stage();
  const submission = { productId: identity.productId, email: identity.email, name: "Customer", rating: 4, body: "A wonderful product to use.", website: "" };
  let saved: { media: Array<{ fileId: string; kind: "IMAGE" }>; status: string; rating: number } | undefined;
  stub(t, db.productReview, "findFirst", async () => null);
  stub(t, db.productReview, "create", async (args: { data: NonNullable<typeof saved> }) => { saved = args.data; return { id: 17n }; });
  const result = await createPendingReview({ shop: identity.shop, customerId: null, submission, productTitle: "Product", admin: noShopify, mediaToken: staged.token, deferMedia: true });
  assert.equal(result.created, true); assert.equal("reviewId" in result && result.reviewId, "17");
  assert.equal(saved!.status, "PENDING"); assert.equal(saved!.rating, 4);
  const pending = await hydrateReviewMedia(undefined, [saved!.media]);
  assert.equal(pending.size, 0); assert.ok(pending.pendingVideoIds.has(saved!.media[0].fileId));
  stub(t, db.productReview, "findFirst", async (args: { where: { id: bigint; shop: string; shopifyProductId: string; reviewerEmail: string } }) => {
    assert.deepEqual(args.where, { id: 17n, shop: identity.shop, shopifyProductId: identity.productId, reviewerEmail: identity.email });
    return saved;
  });
  const input = { shop: identity.shop, submission, reviewId: "17", mediaToken: staged.token, admin: noShopify };
  await assert.rejects(finalizePendingReviewMedia(input), /could not be saved/);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url))).status, 201);
  await assert.rejects(finalizePendingReviewMedia({ ...input, shop: "other.myshopify.com" }), /expired or are invalid/);
  await finalizePendingReviewMedia(input);
  await finalizePendingReviewMedia(input); // A lost finalize response can be retried.
  assert.equal((await hydrateReviewMedia(undefined, [saved!.media])).size, 1);
  assert.equal(saved!.status, "PENDING");
  stub(t, db.productReview, "findFirst", async () => ({ media: [] }));
  await assert.rejects(finalizePendingReviewMedia(input), /no longer available/);
});

test("deleting a pending review cancels unfinished uploads and prevents later file resurrection", async (t) => {
  const { stage } = await setup(t); const staged = await stage();
  const claim = verifyUploadClaim(staged.token, identity);
  const media = claim.files.map((file) => ({ fileId: file.resourceUrl, kind: file.kind }));
  assert.equal((await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url))).status, 201);
  stub(t, db.productReview, "findFirst", async () => ({ media }));
  stub(t, db.productReview, "findMany", async () => []);
  stub(t, db.productReview, "deleteMany", async () => ({ count: 1 }));
  await deleteReviewWithAttachments(identity.shop, 17n, noShopify);
  await assert.rejects(createReviewMedia(noShopify, claim, true), /could not be saved/);
  assert.equal((await receiveLocalReviewMedia(uploadRequest(staged.targets[0].url))).status, 410);
  assert.equal((await hydrateReviewMedia(undefined, [media])).size, 0);
});
