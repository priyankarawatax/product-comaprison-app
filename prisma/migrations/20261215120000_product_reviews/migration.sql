CREATE TABLE `product_reviews` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `storeId` BIGINT NOT NULL,
  `shopifyProductId` VARCHAR(64) NOT NULL,
  `productTitle` VARCHAR(255) NOT NULL,
  `shopifyCustomerId` VARCHAR(64) NULL,
  `reviewerName` VARCHAR(80) NOT NULL,
  `reviewerEmailHash` VARCHAR(64) NOT NULL,
  `rating` INTEGER NOT NULL,
  `body` TEXT NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `product_reviews_storeId_shopifyProductId_status_createdAt_idx` (`storeId`, `shopifyProductId`, `status`, `createdAt`),
  INDEX `product_reviews_storeId_status_createdAt_idx` (`storeId`, `status`, `createdAt`),
  INDEX `product_reviews_storeId_reviewerEmailHash_idx` (`storeId`, `reviewerEmailHash`),
  CONSTRAINT `product_reviews_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
