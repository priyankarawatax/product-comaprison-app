import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseReviewSubmission } from "../app/reviews/reviews.server";
import { canUseProductReviews } from "../app/reviews/entitlements";

test("review submission accepts rating, description, name and email without a title or consent", () => {
  const result = parseReviewSubmission({ productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "USER@example.com", website: "" });
  assert.deepEqual(result.data, { productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "" });
});

test("review submission rejects invalid ratings, short descriptions and honeypot traffic", () => {
  assert.equal(parseReviewSubmission({ productId: "123", rating: 6, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "" }).data, undefined);
  assert.equal(parseReviewSubmission({ productId: "123", rating: 5, body: "Short", name: "Priyanka", email: "user@example.com", website: "" }).data, undefined);
  assert.equal(parseReviewSubmission({ productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "spam" }).data, undefined);
});

test("reviews and review settings use shop domains and store normalized plain emails", () => {
  const schema = readFileSync(new URL("../prisma/schema.prisma", import.meta.url), "utf8");
  const server = readFileSync(new URL("../app/reviews/reviews.server.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../prisma/migrations/20261215200000_product_reviews_shop_and_email/migration.sql", import.meta.url), "utf8");
  assert.match(schema, /model ProductReview \{[\s\S]*shop\s+String[\s\S]*reviewerEmail\s+String\?/);
  assert.match(schema, /model ProductReviewSettings \{[\s\S]*shop\s+String\s+@unique/);
  assert.doesNotMatch(schema.slice(schema.indexOf("model ProductReview {"), schema.indexOf("model WishlistSettings {")), /storeId|reviewerEmailHash/);
  assert.match(server, /reviewerEmail: input\.submission\.email/);
  assert.doesNotMatch(server, /createHmac|reviewEmailHash|reviewerEmailHash/);
  assert.match(migration, /SET `review`\.`shop` = `store`\.`shop`/);
  assert.match(migration, /DROP COLUMN `storeId`/);
  assert.match(migration, /DROP COLUMN `reviewerEmailHash`/);
});

test("review block uses the fixed reference design and static verified buyer label", () => {
  const block = readFileSync(new URL("../extensions/product-compare/blocks/product-reviews.liquid", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.css", import.meta.url), "utf8");
  assert.match(block, /WHAT DO <span>CUSTOMERS SAY<\/span>/);
  assert.match(block, /ABOUT THIS PRODUCT\?/);
  assert.doesNotMatch(block, /pickwise-reviews__heading[^\n]*product\.title/);
  assert.match(block, /class="pickwise-reviews__rating-line"/);
  assert.match(block, /name="body"/);
  assert.match(block, /data-review-panel hidden/);
  assert.match(block, /data-review-next/);
  assert.match(block, /data-review-step="customer" hidden/);
  assert.match(block, /\{% for rating in \(1\.\.5\) reversed %\}/);
  assert.doesNotMatch(block, /<dialog|data-review-close/);
  assert.doesNotMatch(block, /Review title|consent/i);
  assert.match(script, /verified buyer/);
  assert.match(script, /panel\.hidden = !opening/);
  assert.match(script, /showStep\("customer"\)/);
  assert.match(script, /description\.reportValidity\(\)/);
  assert.match(script, /more\.hidden = result\.summary\.count === 0 \|\| result\.reviews\.length === 0 \|\| !result\.pagination\.hasMore/);
  assert.match(styles, /\.pickwise-reviews__more\[hidden\] \{ display: none; \}/);
  assert.match(styles, /@media \(max-width: 749px\)/);
  assert.match(styles, /\.pickwise-reviews__write \{ width: 100%; \}/);
  assert.match(styles, /\.pickwise-reviews__customer-actions \{ display: grid; grid-template-columns: 1fr; \}/);
  assert.doesNotMatch(script, /showModal\(|dialog\.close\(/);
  assert.doesNotMatch(script, /orderId|order history/i);
});

test("review block has a unique block id and three theme-editor-only preview reviews", () => {
  const block = readFileSync(new URL("../extensions/product-compare/blocks/product-reviews.liquid", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  assert.match(block, /id="pickwise-product-reviews-\{\{ block\.id \}\}"/);
  assert.doesNotMatch(block, /id="pickwise-product-reviews"/);
  assert.match(block, /data-block-id="\{\{ block\.id \}\}"/);
  assert.match(block, /data-theme-editor-preview="\{% if request\.design_mode %\}true\{% else %\}false\{% endif %\}"/);
  assert.equal((block.match(/data-preview-review/g) || []).length, 3);
  assert.match(block, /\{% if request\.design_mode %\}[\s\S]*data-preview-review/);
  assert.doesNotMatch(script, /root\.id = "pickwise-product-reviews"/);
  assert.match(script, /document\.querySelector\("\[data-pickwise-reviews\]"\)/);
  assert.match(script, /root\.dataset\.themeEditorPreview === "true"/);
  assert.match(script, /Preview reviews are shown only in the theme editor/);
});

test("product rating renders the supplied SVG path inline on the storefront", () => {
  const ratingBlock = readFileSync(new URL("../extensions/product-compare/blocks/product-rating.liquid", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.css", import.meta.url), "utf8");
  assert.match(ratingBlock, /<svg class="pickwise-rating-summary__star/);
  assert.match(ratingBlock, /viewBox="0 0 1080 1080"/);
  assert.match(ratingBlock, /fill="currentColor"/);
  assert.doesNotMatch(ratingBlock, /asset_url/);
  assert.match(ratingBlock, /pickwise-rating-summary__star--empty/);
  assert.match(script, /const renderRatingStars/);
  assert.match(script, /createElementNS\("http:\/\/www\.w3\.org\/2000\/svg", "svg"\)/);
  assert.match(script, /renderRatingStars\(element, summary\.average\)/);
  assert.doesNotMatch(styles, /mask: var\(--pr-star-icon\)/);
});

test("review admin shows all reviews in one status-aware table", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /<s-section heading="All reviews">/);
  assert.match(admin, /<s-table variant="auto">/);
  assert.match(admin, />Status<\/s-table-header>/);
  assert.doesNotMatch(admin, /heading="Review moderation"/);
  assert.doesNotMatch(admin, /where: \{ storeId: store\.id, status \}/);
});

test("review admin shows an illustrated empty state when no reviews exist", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /type=\{query \? "search" : "star-filled"\}/);
  assert.match(admin, /\{query \? "No matching reviews" : "No reviews yet"\}/);
  assert.match(admin, /Customer reviews will appear here after they are submitted/);
  assert.match(admin, /minHeight: 180/);
});

test("review admin provides search, pagination, compact review previews and action menus", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /const PAGE_SIZE = 20/);
  assert.match(admin, /<s-search-field[^>]+name="q"/);
  assert.match(admin, /Page \{page\} of \{totalPages\}/);
  assert.match(admin, /commandFor=\{`review-actions-\$\{review\.id\}`\}/);
  assert.match(admin, /icon="menu-vertical"/);
  assert.match(admin, />Read more<\/s-button>/);
  assert.match(admin, /<s-modal id=\{`review-modal-\$\{review\.id\}`\}/);
  assert.match(admin, /maxWidth: 340/);
  assert.match(admin, /whiteSpace: "nowrap"/);
  assert.match(admin, /return `\$\{day\} \$\{month\} \$\{date\.getFullYear\(\)\}`/);
});

test("review deletion uses a Polaris confirmation modal instead of a browser alert", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(admin, /window\.confirm/);
  assert.match(admin, /commandFor=\{`delete-review-modal-\$\{review\.id\}`\} command="--show"/);
  assert.match(admin, /<s-modal id=\{`delete-review-modal-\$\{review\.id\}`\} heading="Delete review\?"/);
  assert.match(admin, /This action cannot be undone/);
  assert.match(admin, /slot="primary-action"[^>]+tone="critical"[^>]+command="--hide"[^>]+onClick=\{\(\) => updateReview\(review\.id, "DELETE"\)\}/);
  assert.match(admin, /slot="secondary-actions"[^>]+command="--hide">Cancel/);
});

test("review settings tab persists storefront visibility and login controls", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  const proxy = readFileSync(new URL("../app/routes/proxy.reviews.ts", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  assert.match(admin, /role="tablist"/);
  assert.match(admin, />Product Reviews<\/s-button>/);
  assert.match(admin, />Review Settings<\/s-button>/);
  assert.match(admin, /label="Show review date"/);
  assert.match(admin, /label="Show customer name"/);
  assert.match(admin, /label="Show verified customer badge"/);
  assert.match(admin, /label="Customers need to log in to leave reviews"/);
  assert.match(proxy, /settings\.requireLogin && !auth\.customerId/);
  assert.match(script, /settings\.showCustomerName/);
  assert.match(script, /settings\.showVerifiedBadge/);
  assert.match(script, /settings\.showDate/);
  assert.match(script, /root\.style\.setProperty\("--pr-accent", starColor\)/);
  assert.match(script, /Number\(summary\.average\)\.toFixed\(1\).*\/ 5\.0 -/);
  assert.match(script, /reviewSettings\.requireLogin && root\.dataset\.customerLoggedIn !== "true"/);
});

test("review customization tab persists storefront colors and spacing", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  const server = readFileSync(new URL("../app/reviews/reviews.server.ts", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.css", import.meta.url), "utf8");
  assert.match(admin, />Customization<\/s-button>/);
  assert.match(admin, /label="Background color"/);
  assert.match(admin, /label="Text color"/);
  assert.match(admin, /label="Star and accent color"/);
  assert.match(admin, /label="Vertical padding"/);
  assert.match(admin, /label="Horizontal padding"/);
  assert.match(admin, /label="Review section heading"/);
  assert.match(admin, /label="Star size"/);
  assert.match(admin, /label="Write a Review text size"/);
  assert.match(server, /backgroundColor: "#0B1028"/);
  assert.match(server, /textColor: "#FFFFFF"/);
  assert.match(script, /setProperty\("--pr-bg", backgroundColor\)/);
  assert.match(script, /setProperty\("--pr-text", textColor\)/);
  assert.match(script, /setProperty\("--pr-padding-y", `\$\{paddingVertical\}px`\)/);
  assert.match(script, /setProperty\("--pr-padding-x", `\$\{paddingHorizontal\}px`\)/);
  assert.match(script, /setProperty\("--pr-star-size", `\$\{starSize\}px`\)/);
  assert.match(script, /setProperty\("--pr-write-size", `\$\{writeButtonFontSize\}px`\)/);
  assert.match(script, /applyHeading\(root, settings\?\.reviewHeading\)/);
  assert.match(styles, /padding: var\(--pr-padding-y\) max\(var\(--pr-padding-x\), calc\(\(100% - 1254px\) \/ 2\)\)/);
});

test("review settings success banner automatically hides after three seconds", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /window\.setTimeout\(\(\) => setShowSaved\(false\), 3000\)/);
  assert.match(admin, /\{showSaved && <s-banner tone="success">Review settings saved\.<\/s-banner>\}/);
});

test("review settings and customization use the Shopify contextual save bar", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /import \{ SaveBar \} from "@shopify\/app-bridge-react"/);
  assert.match(admin, /<SaveBar id="product-reviews-save-bar" open=\{dirty\}>/);
  assert.match(admin, /<button variant="primary" disabled=\{busy\} onClick=\{saveSettings\}>Save<\/button>/);
  assert.match(admin, /onClick=\{\(\) => setSettings\(savedSettings\)\}>Discard<\/button>/);
  assert.doesNotMatch(admin, />Save settings<\/s-button>/);
  assert.doesNotMatch(admin, />Save customization<\/s-button>/);
});

test("review admin setup tab explains both product review app blocks", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /"reviews" \| "settings" \| "customization" \| "setup"/);
  assert.match(admin, />Setup<\/s-button>/);
  assert.match(admin, /id="setup-panel" role="tabpanel"/);
  assert.match(admin, /Product reviews — required/);
  assert.match(admin, /Product rating — optional/);
  assert.match(admin, /Includes the Write a Review form and Load More button/);
  assert.match(admin, /Online Store → Themes/);
  assert.match(admin, /Click Add block, open Apps, and add Product reviews/);
  assert.match(admin, /Add each block only once per product template/);
});

test("Product Reviews access is available on Free and Pro but not Growth", () => {
  const app = readFileSync(new URL("../app/routes/app.tsx", import.meta.url), "utf8");
  const entitlements = readFileSync(new URL("../app/reviews/entitlements.ts", import.meta.url), "utf8");
  assert.equal(canUseProductReviews("free"), true);
  assert.equal(canUseProductReviews("growth"), false);
  assert.equal(canUseProductReviews("pro"), true);
  assert.doesNotMatch(entitlements, /priyanka-staging|TEST_SHOPS|shop\.toLowerCase/);
  assert.match(entitlements, /PRODUCT_REVIEW_PLANS\.has\(plan\)/);
  assert.match(app, /showProductReviewsNav: canUseProductReviews\(plan\)/);
  assert.match(app, /\{showProductReviewsNav && <Link to="\/app\/reviews">Product Reviews<\/Link>\}/);
});
