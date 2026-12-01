CREATE TABLE `wishlist_monthly_usage` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `storeId` BIGINT NOT NULL,
  `monthKey` VARCHAR(7) NOT NULL,
  `saveCount` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `wishlist_monthly_usage_storeId_monthKey_key` (`storeId`, `monthKey`),
  INDEX `wishlist_monthly_usage_storeId_updatedAt_idx` (`storeId`, `updatedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `wishlist_monthly_usage_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
