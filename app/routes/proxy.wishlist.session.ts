import type { LoaderFunctionArgs } from "react-router";
import { resolveWishlistStore, response, verifiedProxyContext } from "../wishlist/api.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { effectiveWishlistSettings } from "../wishlist/entitlements";
export async function loader({ request }: LoaderFunctionArgs) { if (request.method !== "GET") return response(405); try { const auth = await verifiedProxyContext(request); if (!auth) return response(403, { error: "Unauthorized" }); const store = await resolveWishlistStore(auth.shop); if (!store) return response(404, { error: "Store not found" }); const access = await getStorePlanAccess(auth.shop); const settings = effectiveWishlistSettings(store.settings, access.plan); return response(200, { enabled: settings.enabled, authenticated: Boolean(auth.customerId), customerWishlistAllowed: settings.general.allowCustomers }); } catch { return response(503, { error: "Wishlist unavailable" }); } }
