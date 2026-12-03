import { Prisma } from "@prisma/client";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { fetchActiveSubscription } from "./partner.server";
import { SHOP_QUERY } from "./queries";
import { resolveSubscription } from "./subscription-policy";
import { effectiveAccessPlan, getAccessEntitlements } from "./entitlements";
import { flushReferralCrmOutbox, queueReferralCrmEvent } from "../referral-crm/connector.server";

export async function saveStore(
  admin: AdminApiContext,
  authenticatedShop: string,
) {
  const response = await admin.graphql(SHOP_QUERY);
  const result = await response.json();
  const shop = result.data?.shop;
  const installationId = result.data?.currentAppInstallation?.id as string | undefined;
  if (!shop || shop.myshopifyDomain !== authenticatedShop) {
    throw new Error("Unable to verify store information");
  }
  const details = {
    shopifyId: shop.id,
    shop: shop.myshopifyDomain,
    name: shop.name,
    primaryDomain: shop.primaryDomain.host,
    currencyCode: shop.currencyCode,
    timezone: shop.ianaTimezone,
    isDevelopmentStore: shop.plan?.partnerDevelopment === true,
    uninstalledAt: null,
  };
  return db.$transaction(async (tx) => {
    const existing = await tx.store.findUnique({
      where: { shop: authenticatedShop },
      select: { uninstalledAt: true },
    });
    const store = await tx.store.upsert({
      where: { shop: authenticatedShop },
      create: details,
      update: details,
    });
    if (!existing || existing.uninstalledAt) {
      await queueReferralCrmEvent(tx, {
        eventType: "APP_INSTALLED",
        shopDomain: authenticatedShop,
        installationId,
        data: { status: "ACTIVE" },
      });
    }
    return store;
  });
}

export async function syncSubscription(store: {
  id: bigint;
  shopifyId: string;
  shop: string;
}) {
  const startedAt = new Date();
  const subscription = await fetchActiveSubscription(store.shopifyId);
  const matched = resolveSubscription(subscription, {
    free: process.env.SHOPIFY_FREE_ITEM_HANDLE || "free",
    growth: process.env.SHOPIFY_GROWTH_ITEM_HANDLE || "starter",
    pro: process.env.SHOPIFY_PRO_ITEM_HANDLE || "growth",
  });
  const data = {
    status: subscription ? (matched ? "ACTIVE" : "UNRECOGNIZED") : "INACTIVE",
    planKey: matched?.plan.key ?? null,
    itemHandle: matched?.item.handle ?? null,
    billingPeriod: subscription?.billingPeriod ?? null,
    amount: matched?.item.price.amount ?? null,
    currencyCode: matched?.item.price.currency ?? null,
    creditAllowance: 0,
    creditRenewal: null,
    cancelAtEndOfCycle: subscription?.cancelAtEndOfCycle ?? false,
    trialEndsAt: subscription?.trialEndsAt
      ? new Date(subscription.trialEndsAt)
      : null,
    currentPeriodStart: subscription?.currentBillingCycle
      ? new Date(subscription.currentBillingCycle.startTime)
      : null,
    currentPeriodEnd: subscription?.currentBillingCycle
      ? new Date(subscription.currentBillingCycle.endTime)
      : null,
    legacySubscriptionId: subscription?.legacySubscriptionId ?? null,
    snapshot: subscription
      ? (JSON.parse(JSON.stringify(subscription)) as Prisma.InputJsonValue)
      : Prisma.DbNull,
    syncedAt: startedAt,
  };
  // Serializes concurrent sync/uninstall writes and rejects older observations.
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM stores WHERE id = ${store.id} FOR UPDATE`;
    const currentStore = await tx.store.findUniqueOrThrow({
      where: { id: store.id },
    });
    const current = await tx.subscription.findUnique({
      where: { shop: store.shop },
    });
    if (currentStore.uninstalledAt || (current && current.syncedAt > startedAt))
      return current;
    const updated = await tx.subscription.upsert({
      where: { shop: store.shop },
      create: { shop: store.shop, ...data },
      update: data,
    });
    await queueReferralCrmEvent(tx, {
      eventType: "SUBSCRIPTION_RECONCILED",
      shopDomain: store.shop,
      installationId: store.shopifyId,
      eventTimestamp: startedAt,
      data: {
        subscriptionId: updated.legacySubscriptionId || `pickwise:${store.shop}`,
        status: updated.status === "ACTIVE" ? (Number(updated.amount ?? 0) > 0 ? "ACTIVE_PAID" : "FREE") : "UNKNOWN",
        planName: updated.planKey || "Free",
        planPrice: updated.amount?.toString() ?? "0",
        currency: updated.currencyCode,
        billingInterval: updated.billingPeriod,
        trialEndsAt: updated.trialEndsAt?.toISOString(),
        currentPeriodStart: updated.currentPeriodStart?.toISOString(),
        currentPeriodEnd: updated.currentPeriodEnd?.toISOString(),
      },
    });
    return updated;
  });
}

export async function loadBilling(
  admin: AdminApiContext,
  shop: string,
  approvedPlanHandle?: string | null,
) {
  const store = await saveStore(admin, shop);
  // Development stores use Shopify's test pricing, but feature access still
  // follows the verified plan selected by the merchant.
  const subscription = await syncSubscription(store);
  const delivery = await flushReferralCrmOutbox();
  if (delivery.failed) console.error("Referral CRM subscription synchronization failed", delivery);
  let billingSelectionRequired = store.billingSelectionRequired;
  if (
    billingSelectionRequired &&
    approvedPlanHandle &&
    subscription?.status === "ACTIVE" &&
    !subscription.cancelAtEndOfCycle &&
    subscription.itemHandle === approvedPlanHandle
  ) {
    await db.store.update({
      where: { id: store.id },
      data: { billingSelectionRequired: false },
    });
    billingSelectionRequired = false;
  }
  const accessPlan = billingSelectionRequired
    ? "free"
    : effectiveAccessPlan(subscription);
  const installationResponse = await admin.graphql(`#graphql
    query BillingEntitlementOwner { currentAppInstallation { id } }
  `);
  const installation = await installationResponse.json();
  const ownerId = installation.data?.currentAppInstallation?.id;
  if (!ownerId) throw new Error("Unable to update storefront entitlements");
  const entitlementResponse = await admin.graphql(`#graphql
    mutation SaveStorefrontEntitlements($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) { userErrors { field message } }
    }
  `, {
    variables: {
      metafields: [{
        ownerId,
        namespace: "comparison",
        key: "plan_entitlements",
        type: "json",
        value: JSON.stringify(
          getAccessEntitlements(accessPlan),
        ),
      }],
    },
  });
  const entitlementResult = await entitlementResponse.json();
  if (
    ("errors" in entitlementResult && Array.isArray(entitlementResult.errors) && entitlementResult.errors.length > 0) ||
    entitlementResult.data?.metafieldsSet?.userErrors?.length
  ) throw new Error("Unable to update storefront entitlements");
  return { store, subscription, accessPlan, billingSelectionRequired };
}
