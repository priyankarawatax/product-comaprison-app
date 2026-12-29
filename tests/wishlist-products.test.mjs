/* global globalThis */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { build } from "esbuild";
import { parse, visit } from "graphql";

// Exercise the real loader without loading Shopify credentials or the database.
const bundled = await build({
  entryPoints: ["app/routes/proxy.wishlist.products.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [{
    name: "wishlist-api-fixture",
    setup(builder) {
      builder.onResolve({ filter: /wishlist\/api\.server$/ }, () => ({ path: "api", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: `
          export const productIdPattern = /^\\d+$/;
          export const response = (status, body) => Response.json(body || {}, { status });
          export const resolveWishlistStore = async () => ({ settings: { enabled: true } });
          export const verifiedProxyContext = async () => ({
            shop: "test.myshopify.com",
            admin: { graphql: (...args) => globalThis.wishlistProductQuery(...args) }
          });
        `,
        loader: "js",
      }));
    },
  }],
});
const { loader } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

for (const lookup of ["ids=10588949053729", "handles=classic-tote-designer-44"]) {
  for (const [amount, currency] of [["2625.00", "INR"], ["1499.95", "USD"], ["0.00", "USD"]]) {
    test(`wishlist API preserves decimal ${amount} ${currency} via ${lookup.split("=")[0]}`, async () => {
      globalThis.wishlistProductQuery = async (query, { variables }) => {
        const fields = [];
        visit(parse(query), { Field(node) { fields.push(node); } });
        const range = fields.find((node) => node.alias?.value === "priceRange");
        assert.equal(range?.name.value, "priceRangeV2", "query must request decimal MoneyV2 prices");
        const product = {
          id: "gid://shopify/Product/10588949053729",
          title: "Classic Tote Designer",
          handle: "classic-tote-designer-44",
          status: "ACTIVE",
          priceRange: { minVariantPrice: { amount, currencyCode: currency } },
          compareAtPriceRange: { minVariantCompareAtPrice: { amount: "3000.00", currencyCode: currency } },
          variants: { nodes: [{ id: "gid://shopify/ProductVariant/53715223445793", title: "Default Title", price: amount, availableForSale: true }] },
        };
        return Response.json({ data: variables.ids ? { nodes: [product] } : { products: { nodes: [product] } } });
      };
      try {
        const response = await loader({ request: new Request(`https://test.example/wishlist/products?${lookup}`) });
        assert.equal(response.status, 200);
        const { products: [product] } = await response.json();
        assert.equal(product.price, `${amount} ${currency}`);
        assert.equal(product.currencyCode, currency);
        assert.equal(product.compareAtPrice, "3000.00");
        assert.equal(product.variants[0].price, amount);
        assert.equal(product.variantId, "53715223445793");
        assert.equal(product.available, true);
      } finally {
        delete globalThis.wishlistProductQuery;
      }
    });
  }
}
