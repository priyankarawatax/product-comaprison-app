import db from "../db.server";
import { createReviewMedia, deleteReviewMedia, hydrateReviewMedia, storedReviewMedia, verifyUploadClaim, type ReviewAdmin, type ReviewMedia } from "./media.server";
import { isLocalReviewMedia } from "./storage.server";

export const REVIEW_PAGE_SIZE = 6;
const submissionWindows = new Map<string, { start: number; count: number }>();
export type ProductReviewSettings = { showDate: boolean; showCustomerName: boolean; showVerifiedBadge: boolean; requireLogin: boolean; starColor: string; backgroundColor: string; textColor: string; paddingVertical: number; paddingHorizontal: number; reviewHeading: string; starSize: number; writeButtonFontSize: number };
export const defaultProductReviewSettings: ProductReviewSettings = { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: false, starColor: "#FBA92A", backgroundColor: "#0B1028", textColor: "#FFFFFF", paddingVertical: 80, paddingHorizontal: 24, reviewHeading: "WHAT DO CUSTOMERS SAY ABOUT THIS PRODUCT?", starSize: 16, writeButtonFontSize: 13 };

export type ReviewSubmission = {
  productId: string;
  name: string;
  email: string;
  rating: number;
  body: string;
  website: string;
};

const cleanText = (value: unknown, max: number) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const idPattern = /^[1-9][0-9]{0,19}$/;

export function parseReviewSubmission(value: unknown): { data?: ReviewSubmission; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Invalid review." };
  const input = value as Record<string, unknown>;
  const productId = cleanText(input.productId, 20);
  const name = cleanText(input.name, 80);
  const email = cleanText(input.email, 254).toLowerCase();
  const description = typeof input.body === "string" ? input.body.trim() : "";
  if (description.length > 2000) return { error: "Review must be no more than 2,000 characters." };
  const body = cleanText(description, 2000);
  const website = cleanText(input.website, 200);
  const rating = Number(input.rating);
  if (website) return { error: "Review could not be submitted." };
  if (!idPattern.test(productId)) return { error: "Invalid product." };
  if (name.length < 2) return { error: "Enter your name." };
  if (!emailPattern.test(email)) return { error: "Enter a valid email address." };
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: "Select a rating from 1 to 5 stars." };
  if (body.length < 10) return { error: "Review must be at least 10 characters." };
  return { data: { productId, name, email, rating, body, website: "" } };
}

export async function reviewOriginAllowed(request: Request, shop: string) {
  const originHeader = request.headers.get("Origin");
  if (!originHeader) return false;
  try {
    const origin = new URL(originHeader);
    const store = await db.store.findUnique({ where: { shop }, select: { primaryDomain: true } });
    const allowed = new Set([shop, store?.primaryDomain].filter(Boolean).map((item) => String(item).replace(/^https?:\/\//, "").split("/")[0].toLowerCase()));
    return origin.protocol === "https:" && allowed.has(origin.hostname.toLowerCase());
  } catch { return false; }
}

export function reviewRateAllowed(shop: string, identity: string) {
  const key = `${shop}:${identity}`;
  const now = Date.now();
  const current = submissionWindows.get(key);
  if (!current || now - current.start >= 3_600_000) {
    submissionWindows.set(key, { start: now, count: 1 });
    return true;
  }
  if (current.count >= 5) return false;
  current.count += 1;
  return true;
}

export async function resolveReviewStore(shop: string) {
  return db.store.findUnique({ where: { shop }, select: { shop: true } });
}

export async function getProductReviewSettings(shop: string): Promise<ProductReviewSettings> {
  const settings = await db.productReviewSettings.findUnique({ where: { shop }, select: { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: true, starColor: true, backgroundColor: true, textColor: true, paddingVertical: true, paddingHorizontal: true, reviewHeading: true, starSize: true, writeButtonFontSize: true } });
  return settings || { ...defaultProductReviewSettings };
}

export async function saveProductReviewSettings(shop: string, settings: ProductReviewSettings) {
  const select = { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: true, starColor: true, backgroundColor: true, textColor: true, paddingVertical: true, paddingHorizontal: true, reviewHeading: true, starSize: true, writeButtonFontSize: true } as const;
  return db.productReviewSettings.upsert({ where: { shop }, create: { shop, ...settings }, update: settings, select });
}

export async function validateReviewProduct(admin: { graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response> }, productId: string) {
  const response = await admin.graphql(`#graphql
    query ReviewProduct($id: ID!) {
      product(id: $id) { id title status }
    }
  `, { variables: { id: `gid://shopify/Product/${productId}` } });
  const result = await response.json() as { data?: { product?: { id?: string; title?: string; status?: string } | null }; errors?: unknown[] };
  const product = result.data?.product;
  if (result.errors?.length || !product?.title || product.status !== "ACTIVE") return null;
  return { id: productId, title: product.title.slice(0, 255) };
}

export async function createPendingReview(input: { shop: string; customerId: string | null; submission: ReviewSubmission; productTitle: string; admin?: ReviewAdmin; mediaToken?: unknown; deferMedia?: boolean }) {
  const duplicateSince = new Date(Date.now() - 86_400_000);
  const duplicate = await db.productReview.findFirst({
    where: { shop: input.shop, shopifyProductId: input.submission.productId, reviewerEmail: input.submission.email, createdAt: { gte: duplicateSince } },
    select: { id: true },
  });
  if (duplicate) return { created: false as const, reason: "You have already submitted a review for this product today." };
  let media: ReviewMedia[] = [];
  if (input.mediaToken) {
    if (!input.admin) throw new Error("Attachments are unavailable.");
    const claim = verifyUploadClaim(input.mediaToken, { shop: input.shop, productId: input.submission.productId, email: input.submission.email });
    if (input.deferMedia) {
      if (!claim.files.every((file) => isLocalReviewMedia(file.resourceUrl))) throw new Error("Background attachments require app storage.");
      media = claim.files.map((file) => ({ fileId: file.resourceUrl, kind: file.kind }));
    } else media = await createReviewMedia(input.admin, claim);
  }
  let review;
  try { review = await db.productReview.create({ data: {
    shop: input.shop,
    shopifyProductId: input.submission.productId,
    productTitle: input.productTitle,
    shopifyCustomerId: input.customerId,
    reviewerName: input.submission.name,
    reviewerEmail: input.submission.email,
    rating: input.submission.rating,
    body: input.submission.body,
    status: "PENDING",
    ...(media.length ? { media } : {}),
  } }); } catch (error) {
    if (media.length && input.admin) await deleteReviewMedia(input.admin, media).catch((cleanupError) => console.error("Review attachment cleanup failed", cleanupError));
    throw error;
  }
  return { created: true as const, reviewId: review.id.toString() };
}

export async function finalizePendingReviewMedia(input: { shop: string; submission: ReviewSubmission; reviewId: string; mediaToken: unknown; admin: ReviewAdmin }) {
  if (!/^[1-9][0-9]{0,19}$/.test(input.reviewId)) throw new Error("Invalid review.");
  const claim = verifyUploadClaim(input.mediaToken, { shop: input.shop, productId: input.submission.productId, email: input.submission.email });
  if (!claim.files.every((file) => isLocalReviewMedia(file.resourceUrl))) throw new Error("Invalid background attachments.");
  const review = await db.productReview.findFirst({ where: { id: BigInt(input.reviewId), shop: input.shop, shopifyProductId: claim.productId, reviewerEmail: claim.email }, select: { media: true } });
  const stored = storedReviewMedia(review?.media);
  if (!review || stored.length !== claim.files.length || !claim.files.every((file) => stored.some((item) => item.fileId === file.resourceUrl && item.kind === file.kind))) throw new Error("Review attachments are no longer available.");
  await createReviewMedia(input.admin, claim, true);
}

export async function approvedReviewPage(shop: string, productId: string, page: number, admin?: ReviewAdmin) {
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 1000) : 1;
  const where = { shop, shopifyProductId: productId, status: "APPROVED" };
  const [reviews, aggregate, settings] = await Promise.all([
    db.productReview.findMany({ where, orderBy: { createdAt: "desc" }, skip: (safePage - 1) * REVIEW_PAGE_SIZE, take: REVIEW_PAGE_SIZE, select: { id: true, reviewerName: true, rating: true, body: true, createdAt: true, media: true } }),
    db.productReview.aggregate({ where, _count: { _all: true }, _avg: { rating: true } }),
    getProductReviewSettings(shop),
  ]);
  const count = aggregate._count._all;
  const attachments = await hydrateReviewMedia(admin, reviews.map((review) => review.media));
  return {
    reviews: reviews.map((review) => ({ id: review.id.toString(), name: review.reviewerName, rating: review.rating, body: review.body, createdAt: review.createdAt.toISOString(), verifiedLabel: true, mediaPending: storedReviewMedia(review.media).some((item) => attachments.pendingVideoIds.has(item.fileId)), media: storedReviewMedia(review.media).flatMap((item) => attachments.has(item.fileId) ? [attachments.get(item.fileId)!] : []) })),
    summary: { count, average: count ? Number((aggregate._avg.rating || 0).toFixed(1)) : 0 },
    pagination: { page: safePage, pageSize: REVIEW_PAGE_SIZE, hasMore: safePage * REVIEW_PAGE_SIZE < count },
    settings,
  };
}
