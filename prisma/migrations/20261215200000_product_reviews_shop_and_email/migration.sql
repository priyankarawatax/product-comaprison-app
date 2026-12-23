ALTER TABLE `product_reviews`
  ADD COLUMN `shop` VARCHAR(191) NULL,
  ADD COLUMN `reviewerEmail` VARCHAR(254) NULL;

UPDATE `product_reviews` AS `review`
INNER JOIN `stores` AS `store` ON `store`.`id` = `review`.`storeId`
SET `review`.`shop` = `store`.`shop`;

ALTER TABLE `product_reviews`
  DROP FOREIGN KEY `product_reviews_storeId_fkey`,
  DROP INDEX `product_reviews_storeId_shopifyProductId_status_createdAt_idx`,
  DROP INDEX `product_reviews_storeId_status_createdAt_idx`,
  DROP INDEX `product_reviews_storeId_reviewerEmailHash_idx`,
  MODIFY `shop` VARCHAR(191) NOT NULL,
  DROP COLUMN `storeId`,
  DROP COLUMN `reviewerEmailHash`,
  ADD INDEX `product_reviews_shop_shopifyProductId_status_createdAt_idx` (`shop`, `shopifyProductId`, `status`, `createdAt`),
  ADD INDEX `product_reviews_shop_status_createdAt_idx` (`shop`, `status`, `createdAt`),
  ADD INDEX `product_reviews_shop_reviewerEmail_idx` (`shop`, `reviewerEmail`),
  ADD CONSTRAINT `product_reviews_shop_fkey` FOREIGN KEY (`shop`) REFERENCES `stores` (`shop`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `product_review_settings`
  ADD COLUMN `shop` VARCHAR(191) NULL;

UPDATE `product_review_settings` AS `settings`
INNER JOIN `stores` AS `store` ON `store`.`id` = `settings`.`storeId`
SET `settings`.`shop` = `store`.`shop`;

ALTER TABLE `product_review_settings`
  DROP FOREIGN KEY `product_review_settings_storeId_fkey`,
  DROP INDEX `product_review_settings_storeId_key`,
  MODIFY `shop` VARCHAR(191) NOT NULL,
  DROP COLUMN `storeId`,
  ADD UNIQUE INDEX `product_review_settings_shop_key` (`shop`),
  ADD CONSTRAINT `product_review_settings_shop_fkey` FOREIGN KEY (`shop`) REFERENCES `stores` (`shop`) ON DELETE CASCADE ON UPDATE CASCADE;
