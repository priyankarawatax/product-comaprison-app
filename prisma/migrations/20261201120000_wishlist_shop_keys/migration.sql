ALTER TABLE `wishlist_settings` ADD COLUMN `shop` VARCHAR(191) NULL;
UPDATE `wishlist_settings` AS ws
INNER JOIN `stores` AS s ON s.`id` = ws.`storeId`
SET ws.`shop` = s.`shop`;
ALTER TABLE `wishlist_settings` MODIFY `shop` VARCHAR(191) NOT NULL;
ALTER TABLE `wishlist_settings` DROP FOREIGN KEY `wishlist_settings_storeId_fkey`;
DROP INDEX `wishlist_settings_storeId_key` ON `wishlist_settings`;
ALTER TABLE `wishlist_settings` DROP COLUMN `storeId`;
CREATE UNIQUE INDEX `wishlist_settings_shop_key` ON `wishlist_settings`(`shop`);
ALTER TABLE `wishlist_settings` ADD CONSTRAINT `wishlist_settings_shop_fkey` FOREIGN KEY (`shop`) REFERENCES `stores`(`shop`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `wishlist_monthly_usage` ADD COLUMN `shop` VARCHAR(191) NULL;
UPDATE `wishlist_monthly_usage` AS wu
INNER JOIN `stores` AS s ON s.`id` = wu.`storeId`
SET wu.`shop` = s.`shop`;
ALTER TABLE `wishlist_monthly_usage` MODIFY `shop` VARCHAR(191) NOT NULL;
ALTER TABLE `wishlist_monthly_usage` DROP FOREIGN KEY `wishlist_monthly_usage_storeId_fkey`;
DROP INDEX `wishlist_monthly_usage_storeId_monthKey_key` ON `wishlist_monthly_usage`;
DROP INDEX `wishlist_monthly_usage_storeId_updatedAt_idx` ON `wishlist_monthly_usage`;
ALTER TABLE `wishlist_monthly_usage` DROP COLUMN `storeId`;
CREATE UNIQUE INDEX `wishlist_monthly_usage_shop_monthKey_key` ON `wishlist_monthly_usage`(`shop`, `monthKey`);
CREATE INDEX `wishlist_monthly_usage_shop_updatedAt_idx` ON `wishlist_monthly_usage`(`shop`, `updatedAt`);
ALTER TABLE `wishlist_monthly_usage` ADD CONSTRAINT `wishlist_monthly_usage_shop_fkey` FOREIGN KEY (`shop`) REFERENCES `stores`(`shop`) ON DELETE CASCADE ON UPDATE CASCADE;
