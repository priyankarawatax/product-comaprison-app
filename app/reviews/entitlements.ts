import type { PlanKey } from "../billing/entitlements";

export const PRODUCT_REVIEWS_TEST_SHOPS = new Set(["priyanka-staging.myshopify.com"]);

export function canUseProductReviews(plan: PlanKey, shop: string) {
  return plan === "pro" || PRODUCT_REVIEWS_TEST_SHOPS.has(shop.toLowerCase());
}
