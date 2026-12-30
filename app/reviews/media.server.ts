import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { commitLocalReviewMedia, deleteLocalReviewMedia, isLocalReviewMedia, localReviewMediaUrls, prepareLocalReviewMedia } from "./storage.server";

export type ReviewAdmin = { graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response> };
export type ReviewMedia = { fileId: string; kind: "IMAGE" | "VIDEO"; url?: string; previewUrl?: string; downloadUrl?: string };
type UploadFile = { name: string; mimeType: string; size: number; kind: "IMAGE" | "VIDEO" };
type UploadClaim = { shop: string; productId: string; email: string; expires: number; files: Array<{ resourceUrl: string; kind: "IMAGE" | "VIDEO"; size?: number; mimeType?: string }> };
export class ReviewMediaError extends Error {
  constructor(public code: string, message: string, public details: string[] = []) { super(message); this.name = "ReviewMediaError"; }
}
export function reviewMediaFailure(error: unknown): ReviewMediaError {
  if (error instanceof ReviewMediaError) return error;
  const value = error as { message?: string; errors?: Array<{ message?: string; extensions?: { code?: string } }>; body?: { errors?: { graphQLErrors?: Array<{ message?: string; extensions?: { code?: string } }> } } } | null;
  const candidates = value?.body?.errors?.graphQLErrors || value?.errors;
  const errors = Array.isArray(candidates) ? candidates : [];
  const messages = errors.map((item) => typeof item?.message === "string" ? item.message : "").filter(Boolean);
  if (!messages.length && typeof value?.message === "string") messages.push(value.message);
  const denied = errors.some((item) => item?.extensions?.code === "ACCESS_DENIED") || messages.some((message) => /access denied|not authorized|required.*(?:scope|access)|write_files|write_products/i.test(message));
  return new ReviewMediaError(denied ? "REVIEW_MEDIA_PERMISSION_REQUIRED" : "REVIEW_MEDIA_PROVIDER_ERROR", denied
    ? "Photo/video uploads are not available for this store yet. Please contact the store or submit your review without attachments."
    : "Photo/video uploads could not be prepared. Please try again later or submit your review without attachments.", messages);
}
const mediaRequest = async (admin: ReviewAdmin, query: string, variables: Record<string, unknown>) => {
  try {
    const result = await admin.graphql(query, { variables });
    const json = await result.json();
    if (json.errors?.length) throw reviewMediaFailure(json);
    return json;
  } catch (error) { throw reviewMediaFailure(error); }
};
const types: Record<string, { kind: "IMAGE" | "VIDEO"; extension: string; max: number }> = {
  "image/jpeg": { kind: "IMAGE", extension: "jpg", max: 5 * 1024 * 1024 },
  "image/png": { kind: "IMAGE", extension: "png", max: 5 * 1024 * 1024 },
  "image/webp": { kind: "IMAGE", extension: "webp", max: 5 * 1024 * 1024 },
  "video/mp4": { kind: "VIDEO", extension: "mp4", max: 25 * 1024 * 1024 },
  "video/quicktime": { kind: "VIDEO", extension: "mov", max: 25 * 1024 * 1024 },
  "video/webm": { kind: "VIDEO", extension: "webm", max: 25 * 1024 * 1024 },
};
export function parseUploadFiles(value: unknown): UploadFile[] {
  if (!Array.isArray(value) || !value.length || value.length > 5) throw new Error("Choose up to 5 photos or videos.");
  let total = 0;
  let videos = 0;
  return value.map((file) => {
    const type = file && typeof file.mimeType === "string" && Object.hasOwn(types, file.mimeType) ? types[file.mimeType] : undefined;
    if (!type || !Number.isInteger(file.size) || file.size <= 0 || file.size > type.max) throw new Error("Use JPG, PNG or WebP photos up to 5 MB, or MP4, MOV or WebM videos up to 25 MB.");
    if (type.kind === "VIDEO" && ++videos > 1) throw new Error("You can attach a maximum of 1 video per review.");
    total += file.size;
    if (total > 50 * 1024 * 1024) throw new Error("Attachments must be under 50 MB in total.");
    return { name: `review-${randomUUID()}.${type.extension}`, mimeType: file.mimeType, size: file.size, kind: type.kind };
  });
}
const signature = (value: string) => {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new Error("Review media uploads are unavailable.");
  return createHmac("sha256", secret).update(`review-media:${value}`).digest("base64url");
};
export function signUploadClaim(claim: UploadClaim) {
  const payload = Buffer.from(JSON.stringify(claim)).toString("base64url");
  return `${payload}.${signature(payload)}`;
}
export function verifyUploadClaim(token: unknown, identity: { shop: string; productId: string; email: string }): UploadClaim {
  try {
    if (typeof token !== "string" || token.length > 20000) throw new Error();
    const [payload, supplied, extra] = token.split(".");
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(supplied || "");
    if (extra || actual.length !== expected.length || !timingSafeEqual(expected, actual)) throw new Error();
    const claim = JSON.parse(Buffer.from(payload, "base64url").toString()) as UploadClaim;
    if (claim.shop !== identity.shop || claim.productId !== identity.productId || claim.email !== identity.email || claim.expires < Date.now() || !Array.isArray(claim.files) || !claim.files.length || claim.files.length > 5) throw new Error();
    if (claim.files.filter((file) => file.kind === "VIDEO").length > 1) throw new Error();
    return claim;
  } catch { throw new Error("Attachments expired or are invalid. Please select your files again."); }
}

export const STAGE_REVIEW_MEDIA = `#graphql
  mutation StageReviewMedia($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets { url resourceUrl parameters { name value } }
      userErrors { message }
    }
  }`;
export const CREATE_REVIEW_MEDIA = `#graphql
  mutation CreateReviewMedia($files: [FileCreateInput!]!) {
    fileCreate(files: $files) { files { id fileStatus } userErrors { message } }
  }`;
export const READ_REVIEW_MEDIA = `#graphql
  query ReviewMedia($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on MediaImage { id fileStatus image { url } }
      ... on Video { id fileStatus status sources { url mimeType } originalSource { url mimeType } preview { image { url } } }
    }
  }`;
export const DELETE_REVIEW_MEDIA = `#graphql
  mutation DeleteReviewMedia($fileIds: [ID!]!) { fileDelete(fileIds: $fileIds) { deletedFileIds userErrors { message } } }`;
export const FIND_REVIEW_FILES = `#graphql
  query ReviewFilesToDelete($ids: [ID!]!) { nodes(ids: $ids) { id } }`;

export async function stageReviewMedia(_admin: ReviewAdmin, identity: { shop: string; productId: string; email: string }, files: UploadFile[], origin = `https://${identity.shop}`) {
  try {
    const staged = await prepareLocalReviewMedia(files, origin);
    return { targets: staged.targets, token: signUploadClaim({ ...identity, expires: staged.expires, files: staged.files }) };
  } catch (error) {
    throw new ReviewMediaError("REVIEW_MEDIA_STORAGE_UNAVAILABLE", "Photo/video uploads are temporarily unavailable. Please try again later or submit without attachments.", [error instanceof Error ? error.message : "Storage unavailable"]);
  }
}
export async function createReviewMedia(admin: ReviewAdmin, claim: UploadClaim, allowCommitted = false): Promise<ReviewMedia[]> {
  if (claim.files.every((file) => isLocalReviewMedia(file.resourceUrl))) {
    try { return await commitLocalReviewMedia(claim.files, allowCommitted); }
    catch (error) { throw new ReviewMediaError("REVIEW_MEDIA_UPLOAD_INCOMPLETE", "Attachments could not be saved. Please select your files and try again.", [error instanceof Error ? error.message : "Upload incomplete"]); }
  }
  // Compatibility for uploads staged before deployment. New uploads use app storage.
  const json = await mediaRequest(admin, CREATE_REVIEW_MEDIA, { files: claim.files.map((file) => ({ originalSource: file.resourceUrl, contentType: file.kind, alt: "Customer review attachment" })) });
  const data = json.data?.fileCreate;
  const files = data?.files || [];
  if (json.errors?.length || data?.userErrors?.length || files.length !== claim.files.length || files.some((file: { fileStatus: string }) => file.fileStatus === "FAILED")) {
    if (files.length) await deleteReviewMedia(admin, files.map((file: { id: string }) => ({ fileId: file.id, kind: "IMAGE" })));
    throw reviewMediaFailure({ errors: data?.userErrors || [] });
  }
  return files.map((file: { id: string }, index: number) => ({ fileId: file.id, kind: claim.files[index].kind }));
}
export function storedReviewMedia(value: unknown): ReviewMedia[] {
  return Array.isArray(value) ? value.filter((item): item is ReviewMedia => item && typeof item.fileId === "string" && (isLocalReviewMedia(item.fileId) || /^gid:\/\/shopify\/(MediaImage|Video)\/\d+$/.test(item.fileId)) && ["IMAGE", "VIDEO"].includes(item.kind)).slice(0, 5).map(({ fileId, kind }) => ({ fileId, kind })) : [];
}
type HydratedReviewMedia = Map<string, ReviewMedia> & { pendingVideoIds: Set<string> };
type VideoSource = { url?: string; mimeType?: string };
const playableVideoSource = (sources: VideoSource[], original?: VideoSource | null) => {
  const playable = (source: VideoSource, type: "mp4" | "webm") => typeof source?.url === "string" && /^https:\/\//i.test(source.url)
    && (new RegExp(`^video/${type}(?:;|$)`, "i").test(source.mimeType || "") || new RegExp(`\\.${type}(?:[?#]|$)`, "i").test(source.url));
  return sources.find((source) => playable(source, "mp4")) || sources.find((source) => playable(source, "webm"))
    || (original && (playable(original, "mp4") || playable(original, "webm")) ? original : null);
};
export async function hydrateReviewMedia(admin: ReviewAdmin | undefined, values: unknown[]): Promise<HydratedReviewMedia> {
  const references = values.flatMap(storedReviewMedia);
  const ids = [...new Set(references.filter((item) => !isLocalReviewMedia(item.fileId)).map((item) => item.fileId))];
  const kinds = new Map(references.map((item) => [item.fileId, item.kind]));
  const media: HydratedReviewMedia = Object.assign(new Map<string, ReviewMedia>(), { pendingVideoIds: new Set<string>() });
  for (const item of references.filter((file) => isLocalReviewMedia(file.fileId))) {
    try { media.set(item.fileId, { ...item, ...await localReviewMediaUrls(item.fileId) }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") media.pendingVideoIds.add(item.fileId);
      else console.error("App review attachment unavailable", error);
    }
  }
  if (!admin || !ids.length) return media;
  try {
    const result = await admin.graphql(READ_REVIEW_MEDIA, { variables: { ids } });
    const json = await result.json();
    if (json.errors?.length) throw reviewMediaFailure(json);
    for (const node of json.data?.nodes || []) {
      if (!node) continue;
      if (kinds.get(node.id) === "VIDEO") {
        if (node.fileStatus === "FAILED" || node.status === "FAILED") continue;
        const source = playableVideoSource(node.sources || [], node.originalSource);
        // Shopify's media status governs playable video sources independently of file ingestion.
        if (source && (node.status === "READY" || node.fileStatus === "READY")) {
          media.set(node.id, { fileId: node.id, kind: "VIDEO", url: source.url, previewUrl: node.preview?.image?.url });
        } else if (node.status === "PROCESSING" || node.status === "UPLOADED" || node.fileStatus === "PROCESSING" || node.fileStatus === "UPLOADED") {
          media.pendingVideoIds.add(node.id);
        }
      } else if (node.fileStatus === "READY" && /^https:\/\//.test(node.image?.url || "")) {
        media.set(node.id, { fileId: node.id, kind: "IMAGE", url: node.image.url });
      }
    }
  } catch (error) { console.error("Review media unavailable", error); }
  return media;
}
export async function deleteReviewMedia(admin: ReviewAdmin, media: ReviewMedia[]) {
  const references = storedReviewMedia(media);
  for (const item of references.filter((file) => isLocalReviewMedia(file.fileId))) await deleteLocalReviewMedia(item.fileId);
  const ids = [...new Set(references.filter((item) => !isLocalReviewMedia(item.fileId)).map((item) => item.fileId))];
  if (!ids.length) return;
  const presentIds = async (fileIds: string[]) => {
    const result = await admin.graphql(FIND_REVIEW_FILES, { variables: { ids: fileIds } });
    const json = await result.json();
    if (json.errors?.length || !Array.isArray(json.data?.nodes) || json.data.nodes.length !== fileIds.length) throw new Error("Review attachments could not be checked. Please try again.");
    return json.data.nodes.filter((node: { id?: string } | null) => node && fileIds.includes(node.id || "")).map((node: { id: string }) => node.id) as string[];
  };
  const existing = await presentIds(ids);
  if (!existing.length) return;
  const result = await admin.graphql(DELETE_REVIEW_MEDIA, { variables: { fileIds: existing } });
  const json = await result.json();
  const deleted = json.data?.fileDelete?.deletedFileIds;
  if (json.errors?.length || json.data?.fileDelete?.userErrors?.length || !Array.isArray(deleted) || !existing.every((id) => deleted.includes(id))) {
    if ((await presentIds(existing)).length) throw new Error("Review attachments could not be deleted. Please try again.");
  }
}
