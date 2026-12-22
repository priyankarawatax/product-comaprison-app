import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseReviewSubmission, reviewEmailHash } from "../app/reviews/reviews.server";

test("review submission accepts rating, description, name and email without a title or consent", () => {
  const result = parseReviewSubmission({ productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "USER@example.com", website: "" });
  assert.deepEqual(result.data, { productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "" });
});

test("review submission rejects invalid ratings, short descriptions and honeypot traffic", () => {
  assert.equal(parseReviewSubmission({ productId: "123", rating: 6, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "" }).data, undefined);
  assert.equal(parseReviewSubmission({ productId: "123", rating: 5, body: "Short", name: "Priyanka", email: "user@example.com", website: "" }).data, undefined);
  assert.equal(parseReviewSubmission({ productId: "123", rating: 5, body: "A genuinely useful product.", name: "Priyanka", email: "user@example.com", website: "spam" }).data, undefined);
});

test("review emails are stored as deterministic hashes rather than raw addresses", () => {
  const hash = reviewEmailHash("test.myshopify.com", "USER@example.com");
  assert.equal(hash, reviewEmailHash("test.myshopify.com", "user@example.com"));
  assert.equal(hash.length, 64);
  assert.doesNotMatch(hash, /user|example/i);
});

test("review block uses the fixed reference design and static verified buyer label", () => {
  const block = readFileSync(new URL("../extensions/product-compare/blocks/product-reviews.liquid", import.meta.url), "utf8");
  const script = readFileSync(new URL("../extensions/product-compare/assets/product-reviews.js", import.meta.url), "utf8");
  assert.match(block, /WHAT DO <span>CUSTOMERS SAY<\/span>/);
  assert.match(block, /name="body"/);
  assert.doesNotMatch(block, /Review title|consent/i);
  assert.match(script, /verified buyer/);
  assert.doesNotMatch(script, /orderId|order history/i);
});

test("review admin shows all reviews in one status-aware table", () => {
  const admin = readFileSync(new URL("../app/routes/app.reviews.tsx", import.meta.url), "utf8");
  assert.match(admin, /<s-section heading="All reviews">/);
  assert.match(admin, /<s-table variant="auto">/);
  assert.match(admin, />Status<\/s-table-header>/);
  assert.doesNotMatch(admin, /heading="Review moderation"/);
  assert.doesNotMatch(admin, /where: \{ storeId: store\.id, status \}/);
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
  assert.match(admin, /return `\$\{day\} \$\{month\} \$\{date\.getFullYear\(\)\}`/);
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
  assert.match(script, /reviewSettings\.requireLogin && root\.dataset\.customerLoggedIn !== "true"/);
});
