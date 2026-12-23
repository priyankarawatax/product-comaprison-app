import type { PlanKey } from "../billing/entitlements";

const PRODUCT_REVIEW_PLANS = new Set<PlanKey>(["free", "pro"]);

export function canUseProductReviews(plan: PlanKey) {
  return PRODUCT_REVIEW_PLANS.has(plan);
}
