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
  const selected = new URL(request.url).searchParams.get("status")?.toUpperCase();
  const status: ReviewStatus = statuses.includes(selected as ReviewStatus) ? selected as ReviewStatus : "PENDING";
  const [reviews, grouped] = await Promise.all([
    db.productReview.findMany({ where: { storeId: store.id, status }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, productTitle: true, shopifyProductId: true, reviewerName: true, rating: true, body: true, status: true, createdAt: true } }),
    db.productReview.groupBy({ by: ["status"], where: { storeId: store.id }, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(statuses.map((item) => [item, grouped.find((row) => row.status === item)?._count._all || 0]));
  return { status, counts, reviews: reviews.map((review) => ({ ...review, id: review.id.toString(), createdAt: review.createdAt.toISOString() })) };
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
  const { reviews, status, counts } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  return <s-page heading="Product Reviews" inlineSize="large">
    <s-section heading="Review moderation">
      <s-stack gap="base">
        <s-paragraph>Approve customer ratings and descriptions before they appear on product pages. “Verified buyer” is displayed as a static storefront label and does not check order history.</s-paragraph>
        <s-stack direction="inline" gap="small">
          {statuses.map((item) => <s-link key={item} href={`/app/reviews?status=${item.toLowerCase()}`}><s-badge tone={status === item ? "info" : "neutral"}>{label(item)} · {counts[item]}</s-badge></s-link>)}
        </s-stack>
      </s-stack>
    </s-section>
    {fetcher.data?.error && <s-banner tone="critical">{fetcher.data.error}</s-banner>}
    <s-section heading={`${label(status)} reviews`}>
      {reviews.length ? <s-stack gap="base">{reviews.map((review) => <s-box key={review.id} padding="base" borderWidth="base" borderRadius="base">
        <s-stack gap="small">
          <s-stack direction="inline" alignItems="center" justifyContent="space-between" gap="base">
            <s-stack gap="small"><s-heading>{review.productTitle}</s-heading><s-text color="subdued">Product #{review.shopifyProductId} · {new Date(review.createdAt).toLocaleDateString()}</s-text></s-stack>
            <s-badge tone={review.status === "APPROVED" ? "success" : review.status === "REJECTED" ? "critical" : "warning"}>{label(review.status as ReviewStatus)}</s-badge>
          </s-stack>
          <s-text>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)} · {review.reviewerName}</s-text>
          <s-paragraph>{review.body}</s-paragraph>
          <fetcher.Form method="post"><input type="hidden" name="id" value={review.id} /><s-stack direction="inline" gap="small">
            {review.status !== "APPROVED" && <button name="intent" value="APPROVED" disabled={busy}>Approve</button>}
            {review.status !== "REJECTED" && <button name="intent" value="REJECTED" disabled={busy}>Reject</button>}
            <button name="intent" value="DELETE" disabled={busy} onClick={(event) => { if (!window.confirm("Delete this review permanently?")) event.preventDefault(); }}>Delete</button>
          </s-stack></fetcher.Form>
        </s-stack>
      </s-box>)}</s-stack> : <s-box padding="large" background="subdued" borderRadius="base"><s-paragraph>No {label(status).toLowerCase()} reviews.</s-paragraph></s-box>}
    </s-section>
  </s-page>;
}
