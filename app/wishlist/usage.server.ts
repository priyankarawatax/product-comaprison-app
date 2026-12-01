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
    db.store.findUnique({ where: { shop }, select: { shop: true, timezone: true } }),
    getStorePlanAccess(shop),
  ]);
  if (!store) throw new Error("Store installation not found.");
  const monthKey = wishlistMonthKey(now, store.timezone);
  const row = await db.wishlistMonthlyUsage.findUnique({ where: { shop_monthKey: { shop: store.shop, monthKey } } });
  const limit = getWishlistEntitlements(access.plan).monthlySaveLimit;
  const used = row?.saveCount ?? 0;
  return { used, limit, remaining: limit === null ? null : Math.max(0, limit - used), monthKey, resetDate: nextWishlistResetDate(now, store.timezone) };
}

type ReserveInput = { shop: string; timezone: string; count?: number };

export async function reserveWishlistSaves(input: ReserveInput, now = new Date()) {
  const count = input.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error("Invalid Wishlist save count.");
  const access = await getStorePlanAccess(input.shop);
  const limit = getWishlistEntitlements(access.plan).monthlySaveLimit;
  const monthKey = wishlistMonthKey(now, input.timezone);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.wishlistMonthlyUsage.upsert({ where: { shop_monthKey: { shop: input.shop, monthKey } }, create: { shop: input.shop, monthKey }, update: {} });
        await tx.$queryRaw`SELECT id FROM wishlist_monthly_usage WHERE shop = ${input.shop} AND monthKey = ${monthKey} FOR UPDATE`;
        const usage = await tx.wishlistMonthlyUsage.findUniqueOrThrow({ where: { shop_monthKey: { shop: input.shop, monthKey } } });
        if (limit !== null && usage.saveCount + count > limit) throw new WishlistLimitError(`Monthly Wishlist save limit of ${limit} reached.`);
        await tx.wishlistMonthlyUsage.update({ where: { id: usage.id }, data: { saveCount: { increment: count } } });
        return { monthKey, count };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof WishlistLimitError) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034" && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error("Could not save Wishlist item.");
}

export async function releaseWishlistSaves(shop: string, monthKey: string, count: number) {
  if (!Number.isInteger(count) || count < 1) return;
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM wishlist_monthly_usage WHERE shop = ${shop} AND monthKey = ${monthKey} FOR UPDATE`;
    const usage = await tx.wishlistMonthlyUsage.findUnique({ where: { shop_monthKey: { shop, monthKey } } });
    if (!usage) return;
    await tx.wishlistMonthlyUsage.update({
      where: { id: usage.id },
      data: { saveCount: Math.max(0, usage.saveCount - count) },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
