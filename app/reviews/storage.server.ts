import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { cleanupStagedReviewMedia as cleanupStaging } from "../../scripts/cleanup-review-media.mjs";

const idPattern = /^app-review\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|mov|webm)$/;
const mimeTypes: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
export const REVIEW_UPLOAD_CHUNK_SIZE = 512 * 1024;
type LocalFile = { resourceUrl: string; kind: "IMAGE" | "VIDEO"; size?: number; mimeType?: string };
type UploadPermit = { purpose: "upload"; id: string; size: number; mimeType: string; origin: string; expires: number };
type ReadPermit = { purpose: "read"; id: string; download: boolean; expires: number };

export const isLocalReviewMedia = (id: string) => idPattern.test(id);
function root() {
  const directory = process.env.REVIEW_MEDIA_DIR;
  if (process.env.NODE_ENV === "production" && (!directory || !path.isAbsolute(directory))) throw new Error("Set REVIEW_MEDIA_DIR to an absolute persistent directory before enabling review uploads.");
  return path.resolve(directory || ".data/review-media");
}
function filePath(id: string, staged = false) {
  if (!isLocalReviewMedia(id)) throw new Error("Invalid review attachment.");
  return path.join(root(), staged ? "staging" : "files", id.slice("app-review/".length));
}
function baseUrl() {
  const url = new URL(process.env.SHOPIFY_APP_URL || "http://localhost:3000");
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("Review uploads require an HTTPS SHOPIFY_APP_URL.");
  return url.origin;
}
function signature(payload: string) {
  if (!process.env.SHOPIFY_API_SECRET) throw new Error("Review media secret is not configured.");
  return createHmac("sha256", process.env.SHOPIFY_API_SECRET).update(`review-storage:${payload}`).digest("base64url");
}
function sign(permit: UploadPermit | ReadPermit) {
  const payload = Buffer.from(JSON.stringify(permit)).toString("base64url");
  return `${payload}.${signature(payload)}`;
}
export function readStoragePermit(token: string): UploadPermit | ReadPermit {
  try {
    if (token.length > 4000) throw new Error();
    const [payload, supplied, extra] = token.split(".");
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(supplied || "");
    if (extra || expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error();
    const permit = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!isLocalReviewMedia(permit.id) || !Number.isFinite(permit.expires) || permit.expires < Date.now() || !["read", "upload"].includes(permit.purpose)) throw new Error();
    return permit;
  } catch { throw new Error("Attachment link expired or is invalid."); }
}

export async function prepareLocalReviewMedia(files: Array<{ name: string; mimeType: string; size: number; kind: "IMAGE" | "VIDEO" }>, origin: string) {
  const appUrl = baseUrl();
  const batch = randomUUID();
  const directory = path.join(root(), "staging", batch);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const expires = Date.now() + 20 * 60_000;
  const references = files.map((file) => ({ resourceUrl: `app-review/${batch}/${file.name.replace(/^review-/, "")}`, kind: file.kind, mimeType: file.mimeType, size: file.size }));
  return { files: references, expires, targets: references.map((file) => ({
    url: `${appUrl}/review-media/upload?token=${encodeURIComponent(sign({ purpose: "upload", id: file.resourceUrl, origin, size: file.size!, mimeType: file.mimeType!, expires }))}`,
    method: "PUT", headers: { "Content-Type": file.mimeType }, chunkSize: REVIEW_UPLOAD_CHUNK_SIZE,
  })) };
}

function matchesSignature(bytes: Buffer, mime: string) {
  if (mime === "image/jpeg") return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (mime === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/webp") return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (mime === "video/webm") return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return ["video/mp4", "video/quicktime"].includes(mime) && ["ftyp", "moov", "mdat", "wide", "free"].includes(bytes.toString("ascii", 4, 8));
}
export async function receiveLocalReviewMedia(request: Request) {
  const url = new URL(request.url);
  const permit = readStoragePermit(url.searchParams.get("token") || "");
  if (permit.purpose !== "upload" || request.headers.get("Origin") !== permit.origin) return new Response("Forbidden", { status: 403 });
  const headers = { "Access-Control-Allow-Origin": permit.origin, "Access-Control-Allow-Methods": "PUT, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store", Vary: "Origin" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "PUT") return new Response(null, { status: 405, headers });
  if (await access(`${filePath(permit.id, true)}.deleted`).then(() => true, () => false)) return new Response("Attachment was deleted", { status: 410, headers });
  const partText = url.searchParams.get("part");
  const part = partText === null ? null : Number(partText);
  const partCount = Math.ceil(permit.size / REVIEW_UPLOAD_CHUNK_SIZE);
  if (part !== null && (!/^(0|[1-9][0-9]*)$/.test(partText!) || !Number.isInteger(part) || part < 0 || part >= partCount)) return new Response("Invalid attachment part", { status: 400, headers });
  const expectedSize = part === null ? permit.size : Math.min(REVIEW_UPLOAD_CHUNK_SIZE, permit.size - part * REVIEW_UPLOAD_CHUNK_SIZE);
  if (expectedSize > REVIEW_UPLOAD_CHUNK_SIZE) return new Response("Upload this attachment in smaller parts", { status: 413, headers });
  if (!request.body || request.headers.get("Content-Type") !== permit.mimeType || (request.headers.has("Content-Length") && Number(request.headers.get("Content-Length")) !== expectedSize)) return new Response("Invalid attachment", { status: 400, headers });
  const target = `${filePath(permit.id, true)}${part === null ? "" : `.part-${part}`}`;
  // Exclusive reservation prevents a signed upload URL from being replayed or overwritten.
  let reserved;
  try { reserved = await open(`${target}.lock`, "wx", 0o600); }
  catch {
    // A chunk may be retried if the server saved it but the response was lost.
    if (part !== null && await stat(target).then((file) => file.size === expectedSize, () => false)) {
      if (part === partCount - 1) return finishChunkedUpload(permit, headers);
      return new Response(null, { status: 204, headers });
    }
    return new Response("Attachment already uploaded or upload expired", { status: 409, headers });
  }
  await reserved.close();
  try {
    await writeUpload(Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]), target, expectedSize, part === null ? permit.mimeType : undefined);
  } catch (error) {
    await rm(`${target}.lock`, { force: true });
    console.error("Review attachment upload failed", error);
    return new Response("Attachment could not be uploaded", { status: 400, headers });
  }
  if (part !== null && part === partCount - 1) return finishChunkedUpload(permit, headers);
  return new Response(null, { status: 201, headers });
}

async function writeUpload(source: Readable, target: string, expectedSize: number, mimeType?: string) {
  const temporary = `${target}.upload`;
  let size = 0;
  let prefix = Buffer.alloc(0);
  const limit = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length;
    if (size > expectedSize) return callback(new Error("Attachment exceeds allowed size."));
    if (prefix.length < 32) prefix = Buffer.concat([prefix, chunk.subarray(0, 32 - prefix.length)]);
    callback(null, chunk);
  } });
  try {
    await pipeline(source, limit, createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
    if (size !== expectedSize || (mimeType && !matchesSignature(prefix, mimeType))) throw new Error("Invalid attachment contents.");
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function finishChunkedUpload(permit: UploadPermit, headers: Record<string, string>) {
  const target = filePath(permit.id, true);
  const count = Math.ceil(permit.size / REVIEW_UPLOAD_CHUNK_SIZE);
  const parts = Array.from({ length: count }, (_, index) => `${target}.part-${index}`);
  for (const [index, part] of parts.entries()) {
    const size = Math.min(REVIEW_UPLOAD_CHUNK_SIZE, permit.size - index * REVIEW_UPLOAD_CHUNK_SIZE);
    if (!await stat(part).then((file) => file.size === size, () => false)) return new Response("Attachment parts are incomplete", { status: 409, headers });
  }
  let reserved;
  try { reserved = await open(`${target}.lock`, "wx", 0o600); }
  catch {
    const ready = await stat(target).then((file) => file.size === permit.size, () => false);
    return new Response(ready ? null : "Attachment is already being completed", { status: ready ? 201 : 409, headers });
  }
  await reserved.close();
  try {
    // Stream parts in order: even a maximum-size video is never buffered in memory.
    const source = Readable.from((async function* () {
      for (const part of parts) for await (const bytes of createReadStream(part)) yield bytes;
    })());
    await writeUpload(source, target, permit.size, permit.mimeType);
    return new Response(null, { status: 201, headers });
  } catch (error) {
    await rm(`${target}.lock`, { force: true });
    console.error("Review attachment assembly failed", error);
    return new Response("Attachment could not be completed", { status: 400, headers });
  }
}

export async function commitLocalReviewMedia(files: LocalFile[], allowCommitted = false) {
  const committed: string[] = [];
  try {
    for (const file of files) {
      const source = filePath(file.resourceUrl, true);
      if (await access(`${source}.deleted`).then(() => true, () => false)) throw new Error("Attachment was deleted.");
      const target = filePath(file.resourceUrl);
      if (allowCommitted && await stat(target).then((value) => value.size === file.size, () => false)) continue;
      if ((await stat(source)).size !== file.size) throw new Error("Attachment is incomplete.");
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await rename(source, target);
      committed.push(file.resourceUrl);
      if (await access(`${source}.deleted`).then(() => true, () => false)) throw new Error("Attachment was deleted.");
    }
    return files.map((file) => ({ fileId: file.resourceUrl, kind: file.kind }));
  } catch (error) {
    await Promise.all(committed.map(deleteLocalReviewMedia));
    throw error;
  }
}
export async function deleteLocalReviewMedia(id: string) {
  // Cancel unfinished uploads too: a background completion must not resurrect deleted media.
  try { await writeFile(`${filePath(id, true)}.deleted`, "", { mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  await rm(filePath(id), { force: true });
}
export async function localReviewMediaUrls(id: string) {
  await access(filePath(id));
  const url = (download: boolean) => `${baseUrl()}/review-media/file?token=${encodeURIComponent(sign({ purpose: "read", id, download, expires: Date.now() + 24 * 60 * 60_000 }))}`;
  return { url: url(false), downloadUrl: url(true) };
}

export async function serveLocalReviewMedia(request: Request) {
  const permit = readStoragePermit(new URL(request.url).searchParams.get("token") || "");
  if (permit.purpose !== "read") return new Response(null, { status: 403 });
  const target = filePath(permit.id);
  let info;
  try { info = await stat(target); } catch { return new Response(null, { status: 404 }); }
  const headers = new Headers({ "Content-Type": mimeTypes[target.split(".").pop()!] || "application/octet-stream", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Cache-Control": "private, no-store", "Content-Disposition": `${permit.download ? "attachment" : "inline"}; filename="review-${path.basename(target)}"` });
  let start = 0, end = info.size - 1, status = 200;
  const range = request.headers.get("Range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
    start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
    end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
    if (start > end || start >= info.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
    headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`); status = 206;
  }
  headers.set("Content-Length", String(end - start + 1));
  return new Response(request.method === "HEAD" ? null : Readable.toWeb(createReadStream(target, { start, end })) as ReadableStream, { status, headers });
}

// Run via the documented daily command; abandoned uploads never become public files.
export async function cleanupStagedReviewMedia(now = Date.now()) {
  await cleanupStaging(root(), now);
}
