import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { reviewEmailHash } from "../reviews/reviews.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // authenticate.webhook validates Shopify's HMAC signature before any data is
  // read or deleted. Invalid or unsigned requests are rejected by the library.
  const { shop, topic } = await authenticate.webhook(request);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      // This app doesn't store customer profiles or order-level customer data.
      // Storefront analytics are aggregate/pseudonymous and aren't keyed by a
      // Shopify customer ID, so there is no customer record to return.
      break;

    case "CUSTOMERS_REDACT":
      {
        const payload = await request.clone().json().catch(() => null) as { customer?: { id?: number | string; email?: string } } | null;
        const customerId = payload?.customer?.id == null ? "" : String(payload.customer.id);
        const email = typeof payload?.customer?.email === "string" ? payload.customer.email.trim().toLowerCase() : "";
        if (/^[1-9][0-9]{0,19}$/.test(customerId) || email) {
          const store = await db.store.findUnique({ where: { shop }, select: { id: true } });
          if (store) await db.$transaction([
            db.wishlistItem.deleteMany({ where: { storeId: store.id, shopifyCustomerId: customerId } }),
            db.productReview.deleteMany({ where: { storeId: store.id, OR: [
              ...(/^[1-9][0-9]{0,19}$/.test(customerId) ? [{ shopifyCustomerId: customerId }] : []),
              ...(email ? [{ reviewerEmailHash: reviewEmailHash(shop, email) }] : []),
            ] } }),
          ]);
        }
      }
      break;

    case "SHOP_REDACT":
      // Shopify sends this webhook after uninstall. Remove every record owned
      // by the shop; Store relations cascade to subscriptions, finder settings,
      // questions, answers, rules, and feature requests.
      await db.$transaction(async (tx) => {
        await tx.analyticsEvent.deleteMany({ where: { shop } });
        await tx.session.deleteMany({ where: { shop } });
        await tx.store.deleteMany({ where: { shop } });
      });
      break;

    default:
      throw new Response(`Unsupported compliance webhook topic: ${topic}`, {
        status: 400,
      });
  }

  return new Response(null, { status: 200 });
};
