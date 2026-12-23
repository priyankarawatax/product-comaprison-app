import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { limitedJson, response, verifiedProxyContext } from "../wishlist/api.server";
import { approvedReviewPage, createPendingReview, getProductReviewSettings, parseReviewSubmission, resolveReviewStore, reviewEmailHash, reviewOriginAllowed, reviewRateAllowed, validateReviewProduct } from "../reviews/reviews.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { canUseProductReviews } from "../reviews/entitlements";

export async function loader({ request }: LoaderFunctionArgs) {
  if (request.method !== "GET") return response(405);
  try {
    const auth = await verifiedProxyContext(request);
    if (!auth) return response(403, { error: "Unauthorized" });
    const { plan } = await getStorePlanAccess(auth.shop);
    if (!canUseProductReviews(plan, auth.shop)) return response(200, { enabled: false });
    const productId = new URL(request.url).searchParams.get("productId") || "";
    if (!/^[1-9][0-9]{0,19}$/.test(productId)) return response(400, { error: "Invalid product" });
    const store = await resolveReviewStore(auth.shop);
    if (!store) return response(404, { error: "Store not found" });
    const page = Number(new URL(request.url).searchParams.get("page") || "1");
    return response(200, await approvedReviewPage(store.id, productId, page));
  } catch (error) {
    console.error("Product reviews loader failed", error);
    return response(503, { error: "Reviews are temporarily unavailable" });
  }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return response(405);
  try {
    const auth = await verifiedProxyContext(request);
    if (!auth || !auth.admin) return response(403, { error: "Unauthorized" });
    const { plan } = await getStorePlanAccess(auth.shop);
    if (!canUseProductReviews(plan, auth.shop)) return response(403, { error: "Product Reviews requires the Pro plan." });
    if (!await reviewOriginAllowed(request, auth.shop)) return response(403, { error: "Invalid request origin" });
    const store = await resolveReviewStore(auth.shop);
    if (!store) return response(404, { error: "Store not found" });
    const settings = await getProductReviewSettings(store.id);
    if (settings.requireLogin && !auth.customerId) return response(401, { error: "Log in to leave a review." });
    const parsed = parseReviewSubmission(await limitedJson(request, 12_000));
    if (!parsed.data) return response(400, { error: parsed.error || "Invalid review" });
    const identity = auth.customerId || reviewEmailHash(auth.shop, parsed.data.email);
    if (!reviewRateAllowed(auth.shop, identity)) return response(429, { error: "Too many reviews submitted. Please try again later." });
    const product = await validateReviewProduct(auth.admin, parsed.data.productId);
    if (!product) return response(400, { error: "Product is unavailable" });
    const result = await createPendingReview({ storeId: store.id, shop: auth.shop, customerId: auth.customerId, submission: parsed.data, productTitle: product.title });
    if (!result.created) return response(409, { error: result.reason });
    return response(201, { success: true, message: "Thank you! Your review has been submitted for approval." });
  } catch (error) {
    console.error("Product review submission failed", error);
    return response(503, { error: "Review could not be submitted. Please try again." });
  }
}
