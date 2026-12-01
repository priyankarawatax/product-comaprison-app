import { Prisma } from "@prisma/client";
import db from "../db.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { getWishlistEntitlements } from "./entitlements";

export class WishlistLimitError extends Error {}

export function wishlistMonthKey(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  if (!year || !month) throw new Error("Invalid store timezone");
  return `${year}-${month}`;
}

export function nextWishlistResetDate(date: Date, timezone: string) {
  const [year, month] = wishlistMonthKey(date, timezone).split("-").map(Number);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, nextMonth - 1, 1)));
  return `${monthName} 1, ${nextYear}`;
}

export async function getWishlistUsage(shop: string, now = new Date()) {
  const [store, access] = await Promise.all([
    db.store.findUnique({ where: { shop }, select: { id: true, timezone: true } }),
    getStorePlanAccess(shop),
  ]);
  if (!store) throw new Error("Store installation not found.");
  const monthKey = wishlistMonthKey(now, store.timezone);
  const row = await db.wishlistMonthlyUsage.findUnique({ where: { storeId_monthKey: { storeId: store.id, monthKey } } });
  const limit = getWishlistEntitlements(access.plan).monthlySaveLimit;
  const used = row?.saveCount ?? 0;
  return { used, limit, remaining: limit === null ? null : Math.max(0, limit - used), monthKey, resetDate: nextWishlistResetDate(now, store.timezone) };
}

type AddInput = { shop: string; storeId: bigint; customerId: string; productId: string; variantId: string | null; timezone: string };

export async function addWishlistItemWithUsage(input: AddInput, now = new Date()) {
  const access = await getStorePlanAccess(input.shop);
  const limit = getWishlistEntitlements(access.plan).monthlySaveLimit;
  const monthKey = wishlistMonthKey(now, input.timezone);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.wishlistMonthlyUsage.upsert({ where: { storeId_monthKey: { storeId: input.storeId, monthKey } }, create: { storeId: input.storeId, monthKey }, update: {} });
        await tx.$queryRaw`SELECT id FROM wishlist_monthly_usage WHERE storeId = ${input.storeId} AND monthKey = ${monthKey} FOR UPDATE`;
        const existing = await tx.wishlistItem.findUnique({ where: { storeId_shopifyCustomerId_shopifyProductId: { storeId: input.storeId, shopifyCustomerId: input.customerId, shopifyProductId: input.productId } } });
        if (existing) {
          await tx.wishlistItem.update({ where: { id: existing.id }, data: { shopifyVariantId: input.variantId } });
          return { created: false };
        }
        const usage = await tx.wishlistMonthlyUsage.findUniqueOrThrow({ where: { storeId_monthKey: { storeId: input.storeId, monthKey } } });
        if (limit !== null && usage.saveCount >= limit) throw new WishlistLimitError(`Monthly Wishlist save limit of ${limit} reached.`);
        await tx.wishlistItem.create({ data: { storeId: input.storeId, shopifyCustomerId: input.customerId, shopifyProductId: input.productId, shopifyVariantId: input.variantId } });
        await tx.wishlistMonthlyUsage.update({ where: { id: usage.id }, data: { saveCount: { increment: 1 } } });
        return { created: true };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof WishlistLimitError) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error("Could not save Wishlist item.");
}
