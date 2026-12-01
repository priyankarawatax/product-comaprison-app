import type { LoaderFunctionArgs } from "react-router";
import { resolveWishlistStore, response, verifiedProxyContext } from "../wishlist/api.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { effectiveWishlistSettings, getWishlistEntitlements } from "../wishlist/entitlements";
export async function loader({ request }: LoaderFunctionArgs) {
  if (request.method !== "GET") return response(405);
  try { const auth = await verifiedProxyContext(request); if (!auth) return response(403, { error: "Unauthorized" }); const store = await resolveWishlistStore(auth.shop); if (!store) return response(404, { error: "Store not found" });
    if (!store.settings.enabled) return response(200, { enabled: false });
    const access = await getStorePlanAccess(auth.shop);
    const safe = effectiveWishlistSettings(store.settings, access.plan);
    const { button, page, text, general } = safe;
    return response(200, { enabled: true, general, button, page, text, customerAuthenticated: Boolean(auth.customerId), plan: access.plan, entitlements: getWishlistEntitlements(access.plan) });
  } catch { return response(503, { error: "Wishlist unavailable" }); }
}
