import db from "../db.server";

const wishlistEvents = ["wishlist_added", "wishlist_removed", "wishlist_page_viewed", "wishlist_add_to_cart"];

export async function getWishlistAnalytics(shop: string, startDate: Date, endDate: Date) {
  const [groups, activity, products] = await Promise.all([
    db.analyticsEvent.groupBy({ by: ["eventType"], where: { shop, eventType: { in: wishlistEvents }, createdAt: { gte: startDate, lt: endDate } }, _count: { _all: true } }),
    db.$queryRaw<{ day: string; added: bigint | number; removed: bigint | number; pageViews: bigint | number; cart: bigint | number }[]>`
      SELECT DATE_FORMAT(createdAt, '%Y-%m-%d') AS day,
        SUM(eventType = 'wishlist_added') AS added,
        SUM(eventType = 'wishlist_removed') AS removed,
        SUM(eventType = 'wishlist_page_viewed') AS pageViews,
        SUM(eventType = 'wishlist_add_to_cart') AS cart
      FROM analytics_events
      WHERE shop = ${shop} AND createdAt >= ${startDate} AND createdAt < ${endDate}
        AND eventType IN ('wishlist_added', 'wishlist_removed', 'wishlist_page_viewed', 'wishlist_add_to_cart')
      GROUP BY DATE_FORMAT(createdAt, '%Y-%m-%d') ORDER BY day ASC`,
    db.$queryRaw<{ productId: string; added: bigint | number; removed: bigint | number; cart: bigint | number }[]>`
      SELECT productId,
        SUM(eventType = 'wishlist_added') AS added,
        SUM(eventType = 'wishlist_removed') AS removed,
        SUM(eventType = 'wishlist_add_to_cart') AS cart
      FROM analytics_events
      WHERE shop = ${shop} AND createdAt >= ${startDate} AND createdAt < ${endDate}
        AND productId IS NOT NULL
        AND eventType IN ('wishlist_added', 'wishlist_removed', 'wishlist_add_to_cart')
      GROUP BY productId ORDER BY added DESC, cart DESC, productId ASC LIMIT 10`,
  ]);
  const count = (type: string) => groups.find((group) => group.eventType === type)?._count._all || 0;
  const byDay = new Map(activity.map((row) => [row.day, row]));
  const days = [];
  for (let time = startDate.getTime(); time < endDate.getTime(); time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    const row = byDay.get(day);
    days.push({ day, added: Number(row?.added || 0), removed: Number(row?.removed || 0), pageViews: Number(row?.pageViews || 0), cart: Number(row?.cart || 0) });
  }
  const added = count("wishlist_added");
  const removed = count("wishlist_removed");
  const pageViews = count("wishlist_page_viewed");
  const cart = count("wishlist_add_to_cart");
  return {
    summary: { added, removed, pageViews, cart, netAdds: added - removed, cartRate: pageViews ? cart / pageViews * 100 : 0 },
    activity: days,
    products: products.map((row) => ({ productId: row.productId, added: Number(row.added), removed: Number(row.removed), cart: Number(row.cart) })),
  };
}
