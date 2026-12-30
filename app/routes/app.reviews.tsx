import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, data, redirect, useFetcher, useLoaderData, useRevalidator } from "react-router";
import type { Prisma } from "@prisma/client";
import { SaveBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getProductReviewSettings, saveProductReviewSettings, type ProductReviewSettings } from "../reviews/reviews.server";
import { deleteReviewWithAttachments } from "../reviews/delete.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { canUseProductReviews } from "../reviews/entitlements";
import { hydrateReviewMedia, storedReviewMedia } from "../reviews/media.server";

const statuses = ["PENDING", "APPROVED", "REJECTED"] as const;
type ReviewStatus = typeof statuses[number];
const PAGE_SIZE = 20;
const REVIEW_PREVIEW_LENGTH = 140;

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const { plan } = await getStorePlanAccess(session.shop);
  if (!canUseProductReviews(plan)) throw redirect("/app/billing");
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { shop: true } });
  if (!store) throw new Response("Store installation not found.", { status: 404 });
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const requestedPage = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const where: Prisma.ProductReviewWhereInput = { shop: store.shop, ...(query ? { OR: [
    { productTitle: { contains: query } },
    { shopifyProductId: { contains: query } },
    { reviewerName: { contains: query } },
    { reviewerEmail: { contains: query } },
    { body: { contains: query } },
  ] } : {}) };
  const total = await db.productReview.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const [reviews, settings] = await Promise.all([
    db.productReview.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, productTitle: true, shopifyProductId: true, reviewerName: true, reviewerEmail: true, rating: true, body: true, status: true, createdAt: true, media: true } }),
    getProductReviewSettings(store.shop),
  ]);
  const attachments = await hydrateReviewMedia(admin, reviews.map((review) => review.media));
  return { query, page, total, totalPages, settings, reviews: reviews.map((review) => ({ ...review, id: review.id.toString(), createdAt: review.createdAt.toISOString(), attachmentCount: storedReviewMedia(review.media).length, mediaPending: storedReviewMedia(review.media).some((item) => attachments.pendingVideoIds.has(item.fileId)), media: storedReviewMedia(review.media).flatMap((item) => attachments.has(item.fileId) ? [attachments.get(item.fileId)!] : []) })) };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  if (request.method !== "POST") return data({ error: "Method not allowed" }, { status: 405 });
  const { plan } = await getStorePlanAccess(session.shop);
  if (!canUseProductReviews(plan)) return data({ error: "Product Reviews requires the Pro plan." }, { status: 403 });
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { shop: true } });
  if (!store) return data({ error: "Store not found" }, { status: 404 });
  const form = await request.formData();
  const intent = String(form.get("intent") || "").toUpperCase();
  if (intent === "SAVE_SETTINGS") {
    const starColor = String(form.get("starColor") || "").trim().toUpperCase();
    const backgroundColor = String(form.get("backgroundColor") || "").trim().toUpperCase();
    const textColor = String(form.get("textColor") || "").trim().toUpperCase();
    const paddingVertical = Number(form.get("paddingVertical"));
    const paddingHorizontal = Number(form.get("paddingHorizontal"));
    const reviewHeading = String(form.get("reviewHeading") || "").trim().replace(/\s+/g, " ");
    const starSize = Number(form.get("starSize"));
    const writeButtonFontSize = Number(form.get("writeButtonFontSize"));
    if (![starColor, backgroundColor, textColor].every((value) => /^#[0-9A-F]{6}$/.test(value))) return data({ error: "Select valid customization colors." }, { status: 400 });
    if (![paddingVertical, paddingHorizontal].every((value) => Number.isInteger(value) && value >= 0 && value <= 160)) return data({ error: "Padding must be between 0 and 160 pixels." }, { status: 400 });
    if (!reviewHeading || reviewHeading.length > 120) return data({ error: "Review heading must be between 1 and 120 characters." }, { status: 400 });
    if (!Number.isInteger(starSize) || starSize < 12 || starSize > 48) return data({ error: "Star size must be between 12 and 48 pixels." }, { status: 400 });
    if (!Number.isInteger(writeButtonFontSize) || writeButtonFontSize < 10 || writeButtonFontSize > 24) return data({ error: "Write a Review text size must be between 10 and 24 pixels." }, { status: 400 });
    const settings: ProductReviewSettings = {
      showDate: String(form.get("showDate")) === "true",
      showCustomerName: String(form.get("showCustomerName")) === "true",
      showVerifiedBadge: String(form.get("showVerifiedBadge")) === "true",
      requireLogin: String(form.get("requireLogin")) === "true",
      starColor,
      backgroundColor,
      textColor,
      paddingVertical,
      paddingHorizontal,
      reviewHeading,
      starSize,
      writeButtonFontSize,
    };
    return { ok: true, error: null, settings: await saveProductReviewSettings(store.shop, settings) };
  }
  const idText = String(form.get("id") || "");
  if (!/^[1-9][0-9]*$/.test(idText)) return data({ error: "Invalid review" }, { status: 400 });
  const id = BigInt(idText);
  if (intent === "DELETE") {
    try { await deleteReviewWithAttachments(store.shop, id, admin); }
    catch (error) {
      console.error("Review attachment deletion failed", error);
      return data({ error: "Attached files could not be deleted. The review has been kept. Please try again." }, { status: 422 });
    }
    return { ok: true, error: null };
  }
  if (!statuses.includes(intent as ReviewStatus)) return data({ error: "Invalid review status" }, { status: 400 });
  await db.productReview.updateMany({ where: { id, shop: store.shop }, data: { status: intent } });
  return { ok: true, error: null };
}

const label = (status: ReviewStatus) => status.charAt(0) + status.slice(1).toLowerCase();
const formatDate = (value: string) => {
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, "0");
  const month = date.toLocaleString("en-GB", { month: "short" });
  return `${day} ${month} ${date.getFullYear()}`;
};
const reviewPreview = (body: string) => body.length > REVIEW_PREVIEW_LENGTH ? `${body.slice(0, REVIEW_PREVIEW_LENGTH).trimEnd()}…` : body;

export default function ProductReviewsAdmin() {
  const initial = useLoaderData<typeof loader>();
  const { reviews, query, page, total, totalPages } = initial;
  const fetcher = useFetcher<typeof action>();
  const [activeTab, setActiveTab] = useState<"reviews" | "settings" | "customization" | "setup">("reviews");
  const [settings, setSettings] = useState(initial.settings);
  const [savedSettings, setSavedSettings] = useState(initial.settings);
  const [showSaved, setShowSaved] = useState(false);
  const busy = fetcher.state !== "idle";
  const revalidator = useRevalidator();
  const videoRefresh = useRef({ key: "", attempts: 0 });
  const pendingVideoReviews = reviews.filter((review) => review.mediaPending).map((review) => review.id).join(",");
  useEffect(() => {
    if (videoRefresh.current.key !== pendingVideoReviews) videoRefresh.current = { key: pendingVideoReviews, attempts: 0 };
    if (!pendingVideoReviews || activeTab !== "reviews" || busy || revalidator.state !== "idle" || videoRefresh.current.attempts >= 12) return;
    const timer = window.setTimeout(() => { videoRefresh.current.attempts += 1; void revalidator.revalidate(); }, 5000);
    return () => window.clearTimeout(timer);
  }, [pendingVideoReviews, activeTab, busy, revalidator]);
  const dirty = JSON.stringify(settings) !== JSON.stringify(savedSettings);
  useEffect(() => {
    if (!fetcher.data || !("settings" in fetcher.data) || !fetcher.data.settings) return;
    setSettings(fetcher.data.settings);
    setSavedSettings(fetcher.data.settings);
    setShowSaved(true);
    const timer = window.setTimeout(() => setShowSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [fetcher.data]);
  const pageUrl = (nextPage: number) => `/app/reviews?page=${nextPage}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const updateReview = (id: string, intent: ReviewStatus | "DELETE") => {
    void fetcher.submit({ id, intent }, { method: "post" });
  };
  const toggleSetting = (key: keyof ProductReviewSettings, checked: unknown) => setSettings((current) => ({ ...current, [key]: typeof checked === "boolean" ? checked : !current[key] }));
  const saveSettings = () => void fetcher.submit({ intent: "SAVE_SETTINGS", ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, String(value)])) }, { method: "post" });
  return <s-page heading="Product Reviews" inlineSize="large">
    <SaveBar id="product-reviews-save-bar" open={dirty}>
      <button variant="primary" disabled={busy} onClick={saveSettings}>Save</button>
      <button disabled={busy} onClick={() => setSettings(savedSettings)}>Discard</button>
    </SaveBar>
    {fetcher.data?.error && <s-banner tone="critical">{fetcher.data.error}</s-banner>}
    {showSaved && <s-banner tone="success">Review settings saved.</s-banner>}
    <div role="tablist" aria-label="Product review sections" style={{ marginBottom: 16 }}>
      <s-stack direction="inline" gap="base">
        <s-button variant={activeTab === "reviews" ? "primary" : "secondary"} onClick={() => setActiveTab("reviews")}>Product Reviews</s-button>
        <s-button variant={activeTab === "settings" ? "primary" : "secondary"} onClick={() => setActiveTab("settings")}>Review Settings</s-button>
        <s-button variant={activeTab === "customization" ? "primary" : "secondary"} onClick={() => setActiveTab("customization")}>Customization</s-button>
        <s-button variant={activeTab === "setup" ? "primary" : "secondary"} onClick={() => setActiveTab("setup")}>Setup</s-button>
      </s-stack>
    </div>
    {activeTab === "reviews" && <div id="reviews-panel" role="tabpanel"><s-section heading="All reviews">
      <s-stack gap="base">
        <Form method="get"><s-grid gridTemplateColumns="minmax(220px,1fr) auto auto" gap="base" alignItems="end">
          <s-search-field label="Search reviews" labelAccessibilityVisibility="exclusive" name="q" value={query} placeholder="Search product, customer or review"></s-search-field>
          <s-button type="submit" variant="primary">Search</s-button>
          {query && <s-button href="/app/reviews" variant="secondary">Clear</s-button>}
        </s-grid></Form>
        <s-text color="subdued">{total.toLocaleString()} {total === 1 ? "review" : "reviews"}</s-text>
      {reviews.length ? <s-table variant="auto">
        <s-table-header-row>
          <s-table-header listSlot="primary">Product</s-table-header>
          <s-table-header listSlot="labeled">Customer</s-table-header>
          <s-table-header listSlot="labeled">Rating</s-table-header>
          <s-table-header>Review</s-table-header>
          <s-table-header listSlot="labeled">Date</s-table-header>
          <s-table-header listSlot="labeled">Status</s-table-header>
          <s-table-header>Actions</s-table-header>
        </s-table-header-row>
        <s-table-body>{reviews.map((review) => <s-table-row key={review.id}>
          <s-table-cell><s-stack gap="small"><s-text type="strong">{review.productTitle}</s-text><s-text color="subdued">#{review.shopifyProductId}</s-text></s-stack></s-table-cell>
          <s-table-cell><s-stack gap="small"><s-text>{review.reviewerName}</s-text>{review.reviewerEmail && <s-text color="subdued">{review.reviewerEmail}</s-text>}</s-stack></s-table-cell>
          <s-table-cell><span aria-label={`${review.rating} out of 5 stars`}>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</span></s-table-cell>
          <s-table-cell><div style={{ maxWidth: 340, lineHeight: 1.45 }}><s-text>{reviewPreview(review.body)} {review.body.length > REVIEW_PREVIEW_LENGTH && <s-button variant="tertiary" commandFor={`review-modal-${review.id}`}>Read more</s-button>}</s-text>{review.body.length > REVIEW_PREVIEW_LENGTH && <s-modal id={`review-modal-${review.id}`} heading={`Review by ${review.reviewerName}`} size="base"><s-paragraph>{review.body}</s-paragraph></s-modal>}
            {review.attachmentCount > 0 && <><s-button variant="tertiary" commandFor={`review-media-${review.id}`} command="--show">Photos/videos ({review.attachmentCount})</s-button><s-modal id={`review-media-${review.id}`} heading={`Attachments by ${review.reviewerName}`} size="base">
              <s-paragraph>{review.body}</s-paragraph>
              {review.media.length < review.attachmentCount && <s-paragraph>Some attachments are processing or unavailable. Refresh the page shortly.</s-paragraph>}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 16 }}>{review.media.map((media) => <div key={media.fileId} style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: "100%" }}>{media.kind === "VIDEO"
                // eslint-disable-next-line jsx-a11y/media-has-caption -- Customer-uploaded videos do not include caption tracks.
                ? <video key={media.fileId} src={media.url} poster={media.previewUrl} controls playsInline preload="none" aria-label="Customer review video" style={{ width: 280, maxWidth: "100%" }} />
                : <a key={media.fileId} href={media.url} target="_blank" rel="noopener noreferrer"><img src={media.url} alt="Customer review attachment" loading="lazy" style={{ width: 160, maxWidth: "100%", height: 160, objectFit: "contain" }} /></a>}
                <a href={media.downloadUrl || media.url} download target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", alignSelf: "flex-start", gap: 6, padding: "8px 12px", border: "1px solid #d4d4d4", borderRadius: 8, background: "#f7f7f7", color: "#303030", fontSize: 13, fontWeight: 600, lineHeight: "20px", textDecoration: "none", boxShadow: "0 1px 0 rgba(0,0,0,0.05)" }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></svg>
                  Download {media.kind === "VIDEO" ? "video" : "photo"}
                </a>
              </div>)}</div>
            </s-modal></>}
          </div></s-table-cell>
          <s-table-cell><span style={{ whiteSpace: "nowrap" }}>{formatDate(review.createdAt)}</span></s-table-cell>
          <s-table-cell><s-badge tone={review.status === "APPROVED" ? "success" : review.status === "REJECTED" ? "critical" : "warning"}>{label(review.status as ReviewStatus)}</s-badge></s-table-cell>
          <s-table-cell><s-button icon="menu-vertical" commandFor={`review-actions-${review.id}`} accessibilityLabel={`Actions for ${review.reviewerName}`}></s-button><s-menu id={`review-actions-${review.id}`} accessibilityLabel="Review actions">
            {review.status !== "APPROVED" && <s-button variant="tertiary" disabled={busy} onClick={() => updateReview(review.id, "APPROVED")}>Approve</s-button>}
            {review.status !== "REJECTED" && <s-button variant="tertiary" disabled={busy} onClick={() => updateReview(review.id, "REJECTED")}>Reject</s-button>}
            <s-button variant="tertiary" tone="critical" disabled={busy} commandFor={`delete-review-modal-${review.id}`} command="--show">Delete</s-button>
          </s-menu>
          <s-modal id={`delete-review-modal-${review.id}`} heading="Delete review?" size="small">
            <s-paragraph>Are you sure you want to delete this review by {review.reviewerName}? This action cannot be undone.</s-paragraph>
            <s-button slot="primary-action" variant="primary" tone="critical" disabled={busy} commandFor={`delete-review-modal-${review.id}`} command="--hide" onClick={() => updateReview(review.id, "DELETE")}>Delete review</s-button>
            <s-button slot="secondary-actions" disabled={busy} commandFor={`delete-review-modal-${review.id}`} command="--hide">Cancel</s-button>
          </s-modal></s-table-cell>
        </s-table-row>)}</s-table-body>
      </s-table> : <s-box padding="large" background="subdued" border="base" borderRadius="base">
        <div style={{ minHeight: 180, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center" }}>
          <s-stack gap="base" alignItems="center">
            <div style={{ transform: "scale(1.6)", marginBlock: 8 }}><s-icon type={query ? "search" : "star-filled"} size="base" tone="neutral"></s-icon></div>
            <s-stack gap="small" alignItems="center">
              <s-heading>{query ? "No matching reviews" : "No reviews yet"}</s-heading>
              <s-paragraph color="subdued">{query ? "Try a different product, customer, email, or review search." : "Customer reviews will appear here after they are submitted."}</s-paragraph>
            </s-stack>
          </s-stack>
        </div>
      </s-box>}
        {totalPages > 1 && <s-stack direction="inline" gap="base" alignItems="center" justifyContent="center">
          {page > 1 && <s-link href={pageUrl(page - 1)}>Previous</s-link>}
          <s-text>Page {page} of {totalPages}</s-text>
          {page < totalPages && <s-link href={pageUrl(page + 1)}>Next</s-link>}
        </s-stack>}
      </s-stack>
    </s-section></div>}
    {activeTab === "settings" && <div id="settings-panel" role="tabpanel"><s-section heading="Review Settings"><s-stack gap="base">
      <s-switch label="Show review date" checked={settings.showDate} onChange={(event) => toggleSetting("showDate", event.currentTarget.checked)}></s-switch>
      <s-switch label="Show customer name" checked={settings.showCustomerName} onChange={(event) => toggleSetting("showCustomerName", event.currentTarget.checked)}></s-switch>
      <s-switch label="Show verified customer badge" checked={settings.showVerifiedBadge} onChange={(event) => toggleSetting("showVerifiedBadge", event.currentTarget.checked)}></s-switch>
      <s-switch label="Customers need to log in to leave reviews" checked={settings.requireLogin} onChange={(event) => toggleSetting("requireLogin", event.currentTarget.checked)}></s-switch>
    </s-stack></s-section></div>}
    {activeTab === "customization" && <div id="customization-panel" role="tabpanel"><s-section heading="Storefront customization"><s-stack gap="base">
      <s-paragraph color="subdued">Customize the Product Reviews app block without changing its functionality.</s-paragraph>
      <s-grid gridTemplateColumns="repeat(3, minmax(0, 1fr))" gap="base">
        <s-color-field label="Background color" name="backgroundColor" value={settings.backgroundColor} onInput={(event) => { const backgroundColor = event.currentTarget.value; setSettings((current) => ({ ...current, backgroundColor })); }}></s-color-field>
        <s-color-field label="Text color" name="textColor" value={settings.textColor} onInput={(event) => { const textColor = event.currentTarget.value; setSettings((current) => ({ ...current, textColor })); }}></s-color-field>
        <s-color-field label="Star and accent color" name="starColor" value={settings.starColor} onInput={(event) => { const starColor = event.currentTarget.value; setSettings((current) => ({ ...current, starColor })); }}></s-color-field>
      </s-grid>
      <s-grid gridTemplateColumns="repeat(2, minmax(0, 1fr))" gap="base">
        <s-number-field label="Vertical padding" value={String(settings.paddingVertical)} min={0} max={160} step={4} suffix="px" onChange={(event) => { const paddingVertical = Number(event.currentTarget.value); setSettings((current) => ({ ...current, paddingVertical })); }}></s-number-field>
        <s-number-field label="Horizontal padding" value={String(settings.paddingHorizontal)} min={0} max={160} step={4} suffix="px" onChange={(event) => { const paddingHorizontal = Number(event.currentTarget.value); setSettings((current) => ({ ...current, paddingHorizontal })); }}></s-number-field>
      </s-grid>
      <s-text-field label="Review section heading" value={settings.reviewHeading} maxLength={120} onInput={(event) => { const reviewHeading = event.currentTarget.value; setSettings((current) => ({ ...current, reviewHeading })); }}></s-text-field>
      <s-grid gridTemplateColumns="repeat(2, minmax(0, 1fr))" gap="base">
        <s-number-field label="Star size" value={String(settings.starSize)} min={12} max={48} step={1} suffix="px" onChange={(event) => { const starSize = Number(event.currentTarget.value); setSettings((current) => ({ ...current, starSize })); }}></s-number-field>
        <s-number-field label="Write a Review text size" value={String(settings.writeButtonFontSize)} min={10} max={24} step={1} suffix="px" onChange={(event) => { const writeButtonFontSize = Number(event.currentTarget.value); setSettings((current) => ({ ...current, writeButtonFontSize })); }}></s-number-field>
      </s-grid>
    </s-stack></s-section></div>}
    {activeTab === "setup" && <div id="setup-panel" role="tabpanel"><s-section heading="Set up product reviews"><s-stack gap="base">
      <s-banner heading="Add two app blocks to your product template" tone="info">
        The Product reviews block is required. The Product rating block is optional but recommended.
      </s-banner>
      <s-box padding="base" border="base" borderRadius="base">
        <s-stack gap="small">
          <s-heading>1. Product reviews — required</s-heading>
          <s-paragraph>Add this block once to every product template where customers should read and submit reviews.</s-paragraph>
          <s-unordered-list>
            <s-list-item>Shows the review section heading, average rating and review count.</s-list-item>
            <s-list-item>Displays approved customer reviews and the empty state.</s-list-item>
            <s-list-item>Includes the Write a Review form and Load More button.</s-list-item>
          </s-unordered-list>
          <s-paragraph color="subdued">Recommended position: below the main product information.</s-paragraph>
        </s-stack>
      </s-box>
      <s-box padding="base" border="base" borderRadius="base">
        <s-stack gap="small">
          <s-heading>2. Product rating — optional</s-heading>
          <s-paragraph>Add this compact block near the product title. It shows stars, the average rating and review count, and links customers to the full Product reviews section.</s-paragraph>
        </s-stack>
      </s-box>
      <s-heading>How to add the blocks</s-heading>
      <s-ordered-list>
        <s-list-item>In Shopify admin, go to Online Store → Themes and click Customize.</s-list-item>
        <s-list-item>Open Products and select the product template you want to update.</s-list-item>
        <s-list-item>Click Add block, open Apps, and add Product reviews.</s-list-item>
        <s-list-item>Optionally add Product rating near the product title.</s-list-item>
        <s-list-item>Arrange the blocks in the required positions and click Save.</s-list-item>
      </s-ordered-list>
      <s-banner tone="warning">Add each block only once per product template. Repeat these steps for any additional product templates that need reviews.</s-banner>
    </s-stack></s-section></div>}
  </s-page>;
}
