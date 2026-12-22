CREATE TABLE `product_review_settings` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `storeId` BIGINT NOT NULL,
  `showDate` BOOLEAN NOT NULL DEFAULT true,
  `showCustomerName` BOOLEAN NOT NULL DEFAULT true,
  `showVerifiedBadge` BOOLEAN NOT NULL DEFAULT true,
  `requireLogin` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `product_review_settings_storeId_key` (`storeId`),
  CONSTRAINT `product_review_settings_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
