import type { ActionFunctionArgs } from "react-router";
import { randomUUID } from "node:crypto";
import db from "../db.server";
import {
  flushReferralCrmOutbox,
  isReferralCrmConfigured,
  queueReferralCrmEvent,
  verifyReconciliationToken,
} from "../referral-crm/connector.server";

const subscriptionStatus = (status?: string | null, amount?: unknown) => {
  if (status === "ACTIVE") return Number(amount ?? 0) > 0 ? "ACTIVE_PAID" : "FREE";
  if (status === "TRIAL") return "TRIAL";
  if (status === "UNINSTALLED") return "CANCELLED";
  return "UNKNOWN";
};

export const action = async ({ request }: ActionFunctionArgs) => {
  if (!verifyReconciliationToken(request.headers.get("authorization"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isReferralCrmConfigured()) {
    return Response.json({ error: "Referral CRM is not configured" }, { status: 503 });
  }
  const input = await request.json().catch(() => ({})) as { appId?: string };
  if (input.appId && input.appId !== process.env.REFERRAL_CRM_APP_ID) {
    return Response.json({ error: "App ID does not match this connector" }, { status: 400 });
  }
  const stores = await db.store.findMany({ include: { subscription: true } });
  const events: Record<string, unknown>[] = [];
  for (const store of stores) {
    const installationEvent = {
      eventId: randomUUID(),
      eventType: "INSTALLATION_RECONCILED",
      appId: process.env.REFERRAL_CRM_APP_ID,
      shopDomain: store.shop,
      installationId: store.shopifyId,
      eventTimestamp: store.updatedAt.toISOString(),
      data: { status: store.uninstalledAt ? "UNINSTALLED" : "ACTIVE" },
    };
    events.push(installationEvent);
    await db.$transaction(async (tx) => {
      await queueReferralCrmEvent(tx, {
        eventType: "INSTALLATION_RECONCILED",
        shopDomain: store.shop,
        installationId: store.shopifyId,
        eventTimestamp: store.updatedAt,
        data: { status: store.uninstalledAt ? "UNINSTALLED" : "ACTIVE" },
      });
      if (store.subscription) {
        const subscription = store.subscription;
        const subscriptionEvent = {
          eventId: randomUUID(),
          eventType: "SUBSCRIPTION_RECONCILED",
          appId: process.env.REFERRAL_CRM_APP_ID,
          shopDomain: store.shop,
          installationId: store.shopifyId,
          eventTimestamp: subscription.syncedAt.toISOString(),
          data: {
            subscriptionId: subscription.legacySubscriptionId || `pickwise:${store.shop}`,
            status: subscriptionStatus(subscription.status, subscription.amount),
            planName: subscription.planKey || "Free",
            planPrice: subscription.amount?.toString() ?? "0",
            currency: subscription.currencyCode || store.currencyCode,
            billingInterval: subscription.billingPeriod,
            trialEndsAt: subscription.trialEndsAt?.toISOString(),
            currentPeriodStart: subscription.currentPeriodStart?.toISOString(),
            currentPeriodEnd: subscription.currentPeriodEnd?.toISOString(),
          },
        };
        events.push(subscriptionEvent);
        await queueReferralCrmEvent(tx, {
          eventType: "SUBSCRIPTION_RECONCILED",
          shopDomain: store.shop,
          installationId: store.shopifyId,
          eventTimestamp: subscription.syncedAt,
          data: {
            subscriptionId: subscription.legacySubscriptionId || `pickwise:${store.shop}`,
            status: subscriptionStatus(subscription.status, subscription.amount),
            planName: subscription.planKey || "Free",
            planPrice: subscription.amount?.toString() ?? "0",
            currency: subscription.currencyCode || store.currencyCode,
            billingInterval: subscription.billingPeriod,
            trialEndsAt: subscription.trialEndsAt?.toISOString(),
            currentPeriodStart: subscription.currentPeriodStart?.toISOString(),
            currentPeriodEnd: subscription.currentPeriodEnd?.toISOString(),
          },
        });
      }
    });
  }
  const delivery = await flushReferralCrmOutbox(500);
  return Response.json({ stores: stores.length, events, delivery });
};
