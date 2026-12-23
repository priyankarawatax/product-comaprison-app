import { createHmac } from "node:crypto";
import db from "../db.server";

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
  const body = cleanText(input.body, 2000);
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

export function reviewEmailHash(shop: string, email: string) {
  const secret = process.env.SHOPIFY_API_SECRET || process.env.SESSION_SECRET || "pickwise-review-development";
  return createHmac("sha256", secret).update(`${shop}:${email.trim().toLowerCase()}`).digest("hex");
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
  return db.store.findUnique({ where: { shop }, select: { id: true } });
}

export async function getProductReviewSettings(storeId: bigint): Promise<ProductReviewSettings> {
  const settings = await db.productReviewSettings.findUnique({ where: { storeId }, select: { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: true, starColor: true, backgroundColor: true, textColor: true, paddingVertical: true, paddingHorizontal: true, reviewHeading: true, starSize: true, writeButtonFontSize: true } });
  return settings || { ...defaultProductReviewSettings };
}

export async function saveProductReviewSettings(storeId: bigint, settings: ProductReviewSettings) {
  const select = { showDate: true, showCustomerName: true, showVerifiedBadge: true, requireLogin: true, starColor: true, backgroundColor: true, textColor: true, paddingVertical: true, paddingHorizontal: true, reviewHeading: true, starSize: true, writeButtonFontSize: true } as const;
  return db.productReviewSettings.upsert({ where: { storeId }, create: { storeId, ...settings }, update: settings, select });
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

export async function createPendingReview(input: { storeId: bigint; shop: string; customerId: string | null; submission: ReviewSubmission; productTitle: string }) {
  const emailHash = reviewEmailHash(input.shop, input.submission.email);
  const duplicateSince = new Date(Date.now() - 86_400_000);
  const duplicate = await db.productReview.findFirst({
    where: { storeId: input.storeId, shopifyProductId: input.submission.productId, reviewerEmailHash: emailHash, createdAt: { gte: duplicateSince } },
    select: { id: true },
  });
  if (duplicate) return { created: false as const, reason: "You have already submitted a review for this product today." };
  await db.productReview.create({ data: {
    storeId: input.storeId,
    shopifyProductId: input.submission.productId,
    productTitle: input.productTitle,
    shopifyCustomerId: input.customerId,
    reviewerName: input.submission.name,
    reviewerEmailHash: emailHash,
    rating: input.submission.rating,
    body: input.submission.body,
    status: "PENDING",
  } });
  return { created: true as const };
}

export async function approvedReviewPage(storeId: bigint, productId: string, page: number) {
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, 1000) : 1;
  const where = { storeId, shopifyProductId: productId, status: "APPROVED" };
  const [reviews, aggregate, settings] = await Promise.all([
    db.productReview.findMany({ where, orderBy: { createdAt: "desc" }, skip: (safePage - 1) * REVIEW_PAGE_SIZE, take: REVIEW_PAGE_SIZE, select: { id: true, reviewerName: true, rating: true, body: true, createdAt: true } }),
    db.productReview.aggregate({ where, _count: { _all: true }, _avg: { rating: true } }),
    getProductReviewSettings(storeId),
  ]);
  const count = aggregate._count._all;
  return {
    reviews: reviews.map((review) => ({ id: review.id.toString(), name: review.reviewerName, rating: review.rating, body: review.body, createdAt: review.createdAt.toISOString(), verifiedLabel: true })),
    summary: { count, average: count ? Number((aggregate._avg.rating || 0).toFixed(1)) : 0 },
    pagination: { page: safePage, pageSize: REVIEW_PAGE_SIZE, hasMore: safePage * REVIEW_PAGE_SIZE < count },
    settings,
  };
}
