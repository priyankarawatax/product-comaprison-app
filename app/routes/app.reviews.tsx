import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, data, useFetcher, useLoaderData } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";

const statuses = ["PENDING", "APPROVED", "REJECTED"] as const;
type ReviewStatus = typeof statuses[number];
const PAGE_SIZE = 20;
const REVIEW_PREVIEW_LENGTH = 140;

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { id: true } });
  if (!store) throw new Response("Store installation not found.", { status: 404 });
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const requestedPage = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const where: Prisma.ProductReviewWhereInput = { storeId: store.id, ...(query ? { OR: [
    { productTitle: { contains: query } },
    { shopifyProductId: { contains: query } },
    { reviewerName: { contains: query } },
    { body: { contains: query } },
  ] } : {}) };
  const total = await db.productReview.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);
  const reviews = await db.productReview.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, productTitle: true, shopifyProductId: true, reviewerName: true, rating: true, body: true, status: true, createdAt: true } });
  return { query, page, total, totalPages, reviews: reviews.map((review) => ({ ...review, id: review.id.toString(), createdAt: review.createdAt.toISOString() })) };
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticate.admin(request);
  if (request.method !== "POST") return data({ error: "Method not allowed" }, { status: 405 });
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { id: true } });
  if (!store) return data({ error: "Store not found" }, { status: 404 });
  const form = await request.formData();
  const idText = String(form.get("id") || "");
  const intent = String(form.get("intent") || "").toUpperCase();
  if (!/^[1-9][0-9]*$/.test(idText)) return data({ error: "Invalid review" }, { status: 400 });
  const id = BigInt(idText);
  if (intent === "DELETE") {
    await db.productReview.deleteMany({ where: { id, storeId: store.id } });
    return { ok: true, error: null };
  }
  if (!statuses.includes(intent as ReviewStatus)) return data({ error: "Invalid review status" }, { status: 400 });
  await db.productReview.updateMany({ where: { id, storeId: store.id }, data: { status: intent } });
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
  const { reviews, query, page, total, totalPages } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const pageUrl = (nextPage: number) => `/app/reviews?page=${nextPage}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const updateReview = (id: string, intent: ReviewStatus | "DELETE") => {
    if (intent === "DELETE" && !window.confirm("Delete this review permanently?")) return;
    void fetcher.submit({ id, intent }, { method: "post" });
  };
  return <s-page heading="Product Reviews" inlineSize="large">
    {fetcher.data?.error && <s-banner tone="critical">{fetcher.data.error}</s-banner>}
    <s-section heading="All reviews">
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
          <s-table-cell>{review.reviewerName}</s-table-cell>
          <s-table-cell><span aria-label={`${review.rating} out of 5 stars`}>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</span></s-table-cell>
          <s-table-cell><s-stack gap="small"><s-text>{reviewPreview(review.body)}</s-text>{review.body.length > REVIEW_PREVIEW_LENGTH && <><s-button variant="tertiary" commandFor={`review-modal-${review.id}`}>Read more</s-button><s-modal id={`review-modal-${review.id}`} heading={`Review by ${review.reviewerName}`} size="base"><s-paragraph>{review.body}</s-paragraph></s-modal></>}</s-stack></s-table-cell>
          <s-table-cell>{formatDate(review.createdAt)}</s-table-cell>
          <s-table-cell><s-badge tone={review.status === "APPROVED" ? "success" : review.status === "REJECTED" ? "critical" : "warning"}>{label(review.status as ReviewStatus)}</s-badge></s-table-cell>
          <s-table-cell><s-button icon="menu-vertical" commandFor={`review-actions-${review.id}`} accessibilityLabel={`Actions for ${review.reviewerName}`}></s-button><s-menu id={`review-actions-${review.id}`} accessibilityLabel="Review actions">
            {review.status !== "APPROVED" && <s-button variant="tertiary" disabled={busy} onClick={() => updateReview(review.id, "APPROVED")}>Approve</s-button>}
            {review.status !== "REJECTED" && <s-button variant="tertiary" disabled={busy} onClick={() => updateReview(review.id, "REJECTED")}>Reject</s-button>}
            <s-button variant="tertiary" tone="critical" disabled={busy} onClick={() => updateReview(review.id, "DELETE")}>Delete</s-button>
          </s-menu></s-table-cell>
        </s-table-row>)}</s-table-body>
      </s-table> : <s-box padding="large" background="subdued" borderRadius="base"><s-paragraph>No reviews have been submitted yet.</s-paragraph></s-box>}
        {totalPages > 1 && <s-stack direction="inline" gap="base" alignItems="center" justifyContent="center">
          {page > 1 && <s-link href={pageUrl(page - 1)}>Previous</s-link>}
          <s-text>Page {page} of {totalPages}</s-text>
          {page < totalPages && <s-link href={pageUrl(page + 1)}>Next</s-link>}
        </s-stack>}
      </s-stack>
    </s-section>
  </s-page>;
}
