import type { ActionFunctionArgs } from "react-router";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { resolveWishlistStore, response, verifiedProxyContext, limitedJson, parseId, checkMutation, validateProductVariant } from "../wishlist/api.server";
import { getWishlistEntitlements } from "../wishlist/entitlements";
import { mergeCustomerWishlistItems } from "../wishlist/metafield.server";
import { WishlistLimitError } from "../wishlist/usage.server";

export async function loader() { return response(405); }
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return response(405);
  try {
    const auth = await verifiedProxyContext(request);
    if (!auth) return response(403, { error: "Unauthorized" });
    if (!auth.customerId || !auth.admin || !await checkMutation(request, auth.shop, auth.customerId)) return response(403, { error: "Invalid request origin, customer access, or rate limit exceeded" });
    const [store, plan] = await Promise.all([resolveWishlistStore(auth.shop), getStorePlanAccess(auth.shop)]);
    if (!store) return response(404, { error: "Store not found" });
    if (!getWishlistEntitlements(plan.plan).guestMerge || !store.settings.enabled || !store.settings.general.allowCustomers || !store.settings.general.mergeAfterLogin) return response(403, { error: "Wishlist merge requires the Growth plan" });
    const body = await limitedJson(request, 16000);
    const values = body && typeof body === "object" ? (body as Record<string, unknown>).items : null;
    if (!Array.isArray(values) || values.length > 100) return response(400, { error: "Invalid items" });
    const entries = values.map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const row = entry as Record<string, unknown>;
      const productId = parseId(row.productId);
      const variantId = row.variantId == null ? null : parseId(row.variantId);
      return productId && (row.variantId == null || variantId) ? { productId, variantId } : null;
    });
    if (entries.some((entry) => !entry)) return response(400, { error: "Invalid items" });
    for (const entry of entries) if (entry && !await validateProductVariant(auth.admin, entry.productId, entry.variantId)) return response(400, { error: "A product or variant is unavailable" });
    const result = await mergeCustomerWishlistItems({ admin: auth.admin, shop: auth.shop, storeId: store.id, customerId: auth.customerId, timezone: store.timezone }, entries.filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)));
    return response(200, { success: true, items: result.items });
  } catch (error) {
    if (error instanceof WishlistLimitError) return response(429, { error: error.message, code: "WISHLIST_MONTHLY_LIMIT_REACHED" });
    return response(503, { error: "Could not merge Wishlist" });
  }
}
