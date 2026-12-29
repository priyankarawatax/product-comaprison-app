import type { LoaderFunctionArgs } from "react-router";
import { resolveWishlistStore, response, verifiedProxyContext, productIdPattern } from "../wishlist/api.server";
export async function loader({ request }: LoaderFunctionArgs) {
  if (request.method !== "GET") return response(405);
  try {
    const auth = await verifiedProxyContext(request); if (!auth) return response(403, { error: "Unauthorized" });
    const store = await resolveWishlistStore(auth.shop); if (!store) return response(404, { error: "Store not found" }); if (!store.settings.enabled) return response(403, { error: "Wishlist disabled" });
    const query = new URL(request.url).searchParams;
    const ids = [...new Set((query.get("ids") || "").split(",").filter(Boolean))];
    const handles = [...new Set((query.get("handles") || "").split(",").filter(Boolean))];
    if ((!ids.length && !handles.length) || ids.length + handles.length > 50 || ids.some((id) => !productIdPattern.test(id)) || handles.some((handle) => !/^[a-z0-9][a-z0-9-]{0,254}$/.test(handle))) return response(400, { error: "Invalid products" });
    if (!auth.admin) return response(503, { error: "Product access unavailable" });
    // MoneyV2 returns decimal currency amounts; the legacy priceRange uses subunits.
    const productFields = "id title handle productType status featuredImage { url altText } priceRange: priceRangeV2 { minVariantPrice { amount currencyCode } } compareAtPriceRange { minVariantCompareAtPrice { amount currencyCode } } variants(first: 100) { nodes { id title price availableForSale } }";
    const queryText = ids.length
      ? `query WishlistProducts($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { ${productFields} } } }`
      : `query WishlistProducts($query: String!) { products(first: 50, query: $query) { nodes { ${productFields} } } }`;
    const variables = ids.length ? { ids: ids.map((id) => `gid://shopify/Product/${id}`) } : { query: handles.map((handle) => `handle:${handle}`).join(" OR ") };
    const result = await auth.admin.graphql(queryText, { variables });
    type ProductNode = { id: string; title: string; handle: string; productType?: string; status: string; featuredImage?: { url?: string; altText?: string } | null; priceRange?: { minVariantPrice?: { amount?: string; currencyCode?: string } }; compareAtPriceRange?: { minVariantCompareAtPrice?: { amount?: string; currencyCode?: string } }; variants?: { nodes?: Array<{ id: string; title: string; price: string; availableForSale: boolean }> } | null } | null;
    const json = await result.json() as { data?: { nodes?: ProductNode[]; products?: { nodes?: ProductNode[] } }; errors?: unknown[] };
    const productNodes = ids.length ? json.data?.nodes : json.data?.products?.nodes;
    if (json.errors?.length || !productNodes) {
      console.error("Wishlist product query failed", JSON.stringify(json.errors || { missingNodes: true }));
      return response(503, { error: "Products unavailable" });
    }
    const products = productNodes.filter((p): p is NonNullable<typeof p> => p !== null && p.status === "ACTIVE").map((p) => {
      const variants = p.variants?.nodes || [];
      return { id: p.id.split("/").pop(), handle: p.handle, title: p.title, productType: p.productType || "", url: `/products/${encodeURIComponent(p.handle)}`, image: p.featuredImage?.url || null, imageAlt: p.featuredImage?.altText || p.title, available: variants.some((variant) => variant.availableForSale), currencyCode: p.priceRange?.minVariantPrice?.currencyCode || "", price: p.priceRange?.minVariantPrice?.amount ? `${p.priceRange.minVariantPrice.amount} ${p.priceRange.minVariantPrice.currencyCode || ""}`.trim() : "", compareAtPrice: p.compareAtPriceRange?.minVariantCompareAtPrice?.amount || null, variants: variants.map((variant) => ({ id: variant.id.split("/").pop(), title: variant.title, price: variant.price, available: variant.availableForSale })), variantId: variants.find((variant) => variant.availableForSale)?.id.split("/").pop() || null };
    });
    return response(200, { products });
  } catch (error) {
    console.error("Wishlist products proxy failed", error);
    return response(503, { error: "Products unavailable" });
  }
}
