import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { limitedJson, response, verifiedProxyContext } from "../wishlist/api.server";
import { approvedReviewPage, createPendingReview, finalizePendingReviewMedia, getProductReviewSettings, parseReviewSubmission, resolveReviewStore, reviewOriginAllowed, reviewRateAllowed, validateReviewProduct } from "../reviews/reviews.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { canUseProductReviews } from "../reviews/entitlements";
import { parseUploadFiles, stageReviewMedia, verifyUploadClaim, reviewMediaFailure, ReviewMediaError } from "../reviews/media.server";
const uploadWindows = new Map<string, { start: number; count: number }>();

export async function loader({ request }: LoaderFunctionArgs) {
  if (request.method !== "GET") return response(405);
  try {
    const auth = await verifiedProxyContext(request);
    if (!auth) return response(403, { error: "Unauthorized" });
    const { plan } = await getStorePlanAccess(auth.shop);
    if (!canUseProductReviews(plan)) return response(200, { enabled: false });
    const productId = new URL(request.url).searchParams.get("productId") || "";
    if (!/^[1-9][0-9]{0,19}$/.test(productId)) return response(400, { error: "Invalid product" });
    const store = await resolveReviewStore(auth.shop);
    if (!store) return response(404, { error: "Store not found" });
    const page = Number(new URL(request.url).searchParams.get("page") || "1");
    return response(200, await approvedReviewPage(store.shop, productId, page, auth.admin || undefined));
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
    if (!canUseProductReviews(plan)) return response(403, { error: "Product Reviews requires the Pro plan." });
    if (!await reviewOriginAllowed(request, auth.shop)) return response(403, { error: "Invalid request origin" });
    const store = await resolveReviewStore(auth.shop);
    if (!store) return response(404, { error: "Store not found" });
    const settings = await getProductReviewSettings(store.shop);
    if (settings.requireLogin && !auth.customerId) return response(401, { error: "Log in to leave a review." });
    const body = await limitedJson(request, 32_000) as Record<string, unknown> | null;
    const parsed = parseReviewSubmission(body);
    if (!parsed.data) return response(400, { error: parsed.error || "Invalid review" });
    if (body?.intent === "FINALIZE_MEDIA") {
      try {
        await finalizePendingReviewMedia({ shop: store.shop, submission: parsed.data, reviewId: String(body.reviewId || ""), mediaToken: body.mediaToken, admin: auth.admin });
        return response(200, { success: true });
      } catch (error) {
        console.error("Background review attachments failed", error);
        return response(422, { success: false, error: "Your review was saved, but its attachments could not be saved. Please contact the store." });
      }
    }
    if (body?.intent === "STAGE_MEDIA") {
      let files;
      try { files = parseUploadFiles(body.files); } catch (error) { return response(400, { error: error instanceof Error ? error.message : "Invalid attachments." }); }
      const now = Date.now();
      const uploadKey = `${auth.shop}:${auth.customerId || parsed.data.email}`;
      const current = uploadWindows.get(uploadKey);
      if (current && now - current.start < 3_600_000 && current.count >= 5) return response(429, { error: "Too many upload attempts. Please try again later." });
      uploadWindows.set(uploadKey, { start: current && now - current.start < 3_600_000 ? current.start : now, count: current && now - current.start < 3_600_000 ? current.count + 1 : 1 });
      const product = await validateReviewProduct(auth.admin, parsed.data.productId);
      if (!product) return response(400, { error: "Product is unavailable" });
      try {
        const early = body.submitEarly === true;
        if (early && !reviewRateAllowed(auth.shop, auth.customerId || parsed.data.email)) return response(429, { error: "Too many reviews submitted. Please try again later." });
        const staged = await stageReviewMedia(auth.admin, { shop: auth.shop, productId: parsed.data.productId, email: parsed.data.email }, files, request.headers.get("Origin")!);
        if (!early) return response(200, staged);
        const result = await createPendingReview({ shop: store.shop, customerId: auth.customerId, submission: parsed.data, productTitle: product.title, admin: auth.admin, mediaToken: staged.token, deferMedia: true });
        if (!result.created) return response(409, { error: result.reason });
        return response(201, { ...staged, success: true, reviewId: result.reviewId, message: "Thank you! Your review has been submitted for approval." });
      }
      catch (error) {
        const failure = reviewMediaFailure(error);
        console.error("Review upload staging failed", { shop: auth.shop, code: failure.code, details: failure.details });
        // Keep expected upload failures as JSON instead of Shopify's generic 5xx HTML page.
        return response(422, { success: false, error: failure.message, code: failure.code });
      }
    }
    if (body?.mediaToken) {
      try { verifyUploadClaim(body.mediaToken, { shop: auth.shop, productId: parsed.data.productId, email: parsed.data.email }); }
      catch (error) { return response(400, { error: error instanceof Error ? error.message : "Invalid attachments." }); }
    }
    const identity = auth.customerId || parsed.data.email;
    if (!reviewRateAllowed(auth.shop, identity)) return response(429, { error: "Too many reviews submitted. Please try again later." });
    const product = await validateReviewProduct(auth.admin, parsed.data.productId);
    if (!product) return response(400, { error: "Product is unavailable" });
    const result = await createPendingReview({ shop: store.shop, customerId: auth.customerId, submission: parsed.data, productTitle: product.title, admin: auth.admin, mediaToken: body?.mediaToken });
    if (!result.created) return response(409, { error: result.reason });
    return response(201, { success: true, message: "Thank you! Your review has been submitted for approval." });
  } catch (error) {
    if (error instanceof ReviewMediaError) {
      console.error("Product review attachment submission failed", { code: error.code, details: error.details });
      return response(422, { success: false, error: error.message, code: error.code });
    }
    console.error("Product review submission failed", error);
    return response(503, { error: "Review could not be submitted. Please try again." });
  }
}
