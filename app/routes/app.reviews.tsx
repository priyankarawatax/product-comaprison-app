import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

const statuses = ["PENDING", "APPROVED", "REJECTED"] as const;
type ReviewStatus = typeof statuses[number];

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { id: true } });
  if (!store) throw new Response("Store installation not found.", { status: 404 });
  const reviews = await db.productReview.findMany({ where: { storeId: store.id }, orderBy: { createdAt: "desc" }, take: 250, select: { id: true, productTitle: true, shopifyProductId: true, reviewerName: true, rating: true, body: true, status: true, createdAt: true } });
  return { reviews: reviews.map((review) => ({ ...review, id: review.id.toString(), createdAt: review.createdAt.toISOString() })) };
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

export default function ProductReviewsAdmin() {
  const { reviews } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  return <s-page heading="Product Reviews" inlineSize="large">
    {fetcher.data?.error && <s-banner tone="critical">{fetcher.data.error}</s-banner>}
    <s-section heading="All reviews">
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
          <s-table-cell>{review.body}</s-table-cell>
          <s-table-cell>{new Date(review.createdAt).toLocaleDateString()}</s-table-cell>
          <s-table-cell><s-badge tone={review.status === "APPROVED" ? "success" : review.status === "REJECTED" ? "critical" : "warning"}>{label(review.status as ReviewStatus)}</s-badge></s-table-cell>
          <s-table-cell><fetcher.Form method="post"><input type="hidden" name="id" value={review.id} /><s-stack direction="inline" gap="small">
            {review.status !== "APPROVED" && <button name="intent" value="APPROVED" disabled={busy}>Approve</button>}
            {review.status !== "REJECTED" && <button name="intent" value="REJECTED" disabled={busy}>Reject</button>}
            <button name="intent" value="DELETE" disabled={busy} onClick={(event) => { if (!window.confirm("Delete this review permanently?")) event.preventDefault(); }}>Delete</button>
          </s-stack></fetcher.Form></s-table-cell>
        </s-table-row>)}</s-table-body>
      </s-table> : <s-box padding="large" background="subdued" borderRadius="base"><s-paragraph>No reviews have been submitted yet.</s-paragraph></s-box>}
    </s-section>
  </s-page>;
}
