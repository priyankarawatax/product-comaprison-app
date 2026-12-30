import db from "../db.server";
import { deleteReviewMedia, storedReviewMedia, type ReviewAdmin } from "./media.server";

export async function deleteReviewWithAttachments(shop: string, id: bigint, admin: ReviewAdmin) {
  const review = await db.productReview.findFirst({ where: { id, shop }, select: { media: true } });
  if (!review) return;
  const media = storedReviewMedia(review.media);
  if (media.length) {
    const sharedReviews = await db.productReview.findMany({
      where: { shop, id: { not: id }, OR: media.map((item) => ({ media: { array_contains: { fileId: item.fileId } } })) },
      select: { media: true },
    });
    const sharedIds = new Set(sharedReviews.flatMap((item) => storedReviewMedia(item.media).map((file) => file.fileId)));
    await deleteReviewMedia(admin, media.filter((item) => !sharedIds.has(item.fileId)));
  }
  // Keep the review and its IDs available for a retry if Shopify deletion fails.
  await db.productReview.deleteMany({ where: { id, shop } });
}
