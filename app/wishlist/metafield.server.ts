import db from "../db.server";
import { productIdPattern } from "./api.server";
import { releaseWishlistSaves, reserveWishlistSaves } from "./usage.server";

const WISHLIST_KEY = "wishlist";
const MAX_WISHLIST_ITEMS = 500;
const MAX_WRITE_ATTEMPTS = 3;

export type WishlistItem = {
  productId: string;
  variantId: string | null;
  addedAt: string;
};

type AdminClient = {
  graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;
};

type WishlistSnapshot = {
  items: WishlistItem[];
  compareDigest: string | null;
};

class WishlistWriteConflictError extends Error {}

function customerGid(customerId: string) {
  if (!productIdPattern.test(customerId)) throw new Error("Invalid customer ID.");
  return `gid://shopify/Customer/${customerId}`;
}

export function parseWishlistJson(value: unknown): WishlistItem[] {
  const rawItems = value && typeof value === "object" && !Array.isArray(value)
    ? (value as { items?: unknown }).items
    : value;
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set<string>();
  const items: WishlistItem[] = [];
  for (const raw of rawItems.slice(0, MAX_WISHLIST_ITEMS)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (typeof row.productId !== "string" || !productIdPattern.test(row.productId) || seen.has(row.productId)) continue;
    const variantId = row.variantId == null ? null : row.variantId;
    if (variantId !== null && (typeof variantId !== "string" || !productIdPattern.test(variantId))) continue;
    const addedAt = typeof row.addedAt === "string" && Number.isFinite(Date.parse(row.addedAt))
      ? row.addedAt
      : new Date(0).toISOString();
    seen.add(row.productId);
    items.push({ productId: row.productId, variantId, addedAt });
  }
  return items;
}

async function readWishlistMetafield(admin: AdminClient, customerId: string): Promise<WishlistSnapshot> {
  const result = await admin.graphql(
    `query CustomerWishlist($id: ID!) {
      customer(id: $id) {
        wishlist: metafield(key: "${WISHLIST_KEY}") {
          jsonValue
          compareDigest
        }
      }
    }`,
    { variables: { id: customerGid(customerId) } },
  );
  const json = await result.json() as {
    data?: { customer?: { wishlist?: { jsonValue?: unknown; compareDigest?: string | null } | null } | null };
    errors?: Array<{ message?: string }>;
  };
  if (json.errors?.length || !json.data?.customer) {
    throw new Error(json.errors?.[0]?.message || "Customer Wishlist could not be read.");
  }
  const metafield = json.data.customer.wishlist;
  return {
    items: parseWishlistJson(metafield?.jsonValue),
    compareDigest: metafield?.compareDigest ?? null,
  };
}

async function writeWishlistMetafield(admin: AdminClient, customerId: string, items: WishlistItem[], compareDigest: string | null) {
  const result = await admin.graphql(
    `mutation SetCustomerWishlist($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { compareDigest }
        userErrors { field message code }
      }
    }`,
    {
      variables: {
        metafields: [{
          ownerId: customerGid(customerId),
          key: WISHLIST_KEY,
          value: JSON.stringify({ version: 1, items: items.slice(0, MAX_WISHLIST_ITEMS) }),
          compareDigest,
        }],
      },
    },
  );
  const json = await result.json() as {
    data?: { metafieldsSet?: { metafields?: Array<{ compareDigest?: string | null }>; userErrors?: Array<{ field?: string[]; message?: string; code?: string }> } };
    errors?: Array<{ message?: string }>;
  };
  if (json.errors?.length) throw new Error(json.errors[0]?.message || "Customer Wishlist could not be saved.");
  const payload = json.data?.metafieldsSet;
  const userError = payload?.userErrors?.[0];
  if (userError) {
    const conflict = userError.field?.includes("compareDigest")
      || /compare|digest|stale/i.test(`${userError.code || ""} ${userError.message || ""}`);
    if (conflict) throw new WishlistWriteConflictError(userError.message || "Wishlist changed concurrently.");
    throw new Error(userError.message || "Customer Wishlist could not be saved.");
  }
  return payload?.metafields?.[0]?.compareDigest ?? null;
}

async function legacyWishlist(storeId: bigint, customerId: string): Promise<WishlistItem[]> {
  const rows = await db.wishlistItem.findMany({
    where: { storeId, shopifyCustomerId: customerId },
    orderBy: { createdAt: "desc" },
    take: MAX_WISHLIST_ITEMS,
    select: { shopifyProductId: true, shopifyVariantId: true, createdAt: true },
  });
  return rows.map((row) => ({
    productId: row.shopifyProductId,
    variantId: row.shopifyVariantId,
    addedAt: row.createdAt.toISOString(),
  }));
}

async function clearLegacyWishlist(storeId: bigint, customerId: string) {
  await db.wishlistItem.deleteMany({ where: { storeId, shopifyCustomerId: customerId } });
}

export async function loadCustomerWishlist(admin: AdminClient, storeId: bigint, customerId: string): Promise<WishlistSnapshot> {
  const snapshot = await readWishlistMetafield(admin, customerId);
  if (snapshot.compareDigest !== null || snapshot.items.length) return snapshot;
  const legacy = await legacyWishlist(storeId, customerId);
  if (!legacy.length) return snapshot;
  try {
    const compareDigest = await writeWishlistMetafield(admin, customerId, legacy, null);
    await clearLegacyWishlist(storeId, customerId);
    return { items: legacy, compareDigest };
  } catch (error) {
    if (!(error instanceof WishlistWriteConflictError)) throw error;
    const current = await readWishlistMetafield(admin, customerId);
    await clearLegacyWishlist(storeId, customerId);
    return current;
  }
}

type MutationContext = {
  admin: AdminClient;
  shop: string;
  storeId: bigint;
  customerId: string;
  timezone: string;
};

export async function addCustomerWishlistItem(context: MutationContext, item: Omit<WishlistItem, "addedAt">) {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const snapshot = await loadCustomerWishlist(context.admin, context.storeId, context.customerId);
    const existing = snapshot.items.find((entry) => entry.productId === item.productId);
    const nextItem = { ...item, addedAt: existing?.addedAt || new Date().toISOString() };
    const nextItems = [nextItem, ...snapshot.items.filter((entry) => entry.productId !== item.productId)];
    const reservation = existing ? null : await reserveWishlistSaves({ shop: context.shop, timezone: context.timezone });
    try {
      await writeWishlistMetafield(context.admin, context.customerId, nextItems, snapshot.compareDigest);
      await clearLegacyWishlist(context.storeId, context.customerId);
      return { created: !existing, items: nextItems };
    } catch (error) {
      if (reservation) await releaseWishlistSaves(context.shop, reservation.monthKey, reservation.count);
      if (error instanceof WishlistWriteConflictError && attempt < MAX_WRITE_ATTEMPTS - 1) continue;
      throw error;
    }
  }
  throw new Error("Could not save Wishlist item.");
}

export async function removeCustomerWishlistItem(context: Omit<MutationContext, "shop" | "timezone">, productId: string) {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const snapshot = await loadCustomerWishlist(context.admin, context.storeId, context.customerId);
    const nextItems = snapshot.items.filter((entry) => entry.productId !== productId);
    if (nextItems.length === snapshot.items.length) return { items: snapshot.items };
    try {
      await writeWishlistMetafield(context.admin, context.customerId, nextItems, snapshot.compareDigest);
      await clearLegacyWishlist(context.storeId, context.customerId);
      return { items: nextItems };
    } catch (error) {
      if (error instanceof WishlistWriteConflictError && attempt < MAX_WRITE_ATTEMPTS - 1) continue;
      throw error;
    }
  }
  throw new Error("Could not remove Wishlist item.");
}

export async function mergeCustomerWishlistItems(context: MutationContext, incoming: Array<Omit<WishlistItem, "addedAt">>) {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const snapshot = await loadCustomerWishlist(context.admin, context.storeId, context.customerId);
    const existingByProduct = new Map(snapshot.items.map((item) => [item.productId, item]));
    let created = 0;
    const now = new Date().toISOString();
    const incomingByProduct = new Map<string, WishlistItem>();
    for (const item of incoming) {
      if (!existingByProduct.has(item.productId)) created += 1;
      incomingByProduct.set(item.productId, {
        ...item,
        addedAt: existingByProduct.get(item.productId)?.addedAt || now,
      });
    }
    const nextItems = [
      ...[...incomingByProduct.values()].reverse(),
      ...snapshot.items.filter((item) => !incomingByProduct.has(item.productId)),
    ].slice(0, MAX_WISHLIST_ITEMS);
    if (!created && nextItems.every((item, index) => item.productId === snapshot.items[index]?.productId && item.variantId === snapshot.items[index]?.variantId)) {
      return { created: 0, items: snapshot.items };
    }
    const reservation = created
      ? await reserveWishlistSaves({ shop: context.shop, timezone: context.timezone, count: created })
      : null;
    try {
      await writeWishlistMetafield(context.admin, context.customerId, nextItems, snapshot.compareDigest);
      await clearLegacyWishlist(context.storeId, context.customerId);
      return { created, items: nextItems };
    } catch (error) {
      if (reservation) await releaseWishlistSaves(context.shop, reservation.monthKey, reservation.count);
      if (error instanceof WishlistWriteConflictError && attempt < MAX_WRITE_ATTEMPTS - 1) continue;
      throw error;
    }
  }
  throw new Error("Could not merge Wishlist.");
}
