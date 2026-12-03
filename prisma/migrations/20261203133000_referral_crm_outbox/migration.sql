CREATE TABLE `referral_crm_outbox` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `eventId` VARCHAR(36) NOT NULL,
  `eventType` VARCHAR(80) NOT NULL,
  `payload` JSON NOT NULL,
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `sentAt` DATETIME(3) NULL,
  `lastError` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `referral_crm_outbox_eventId_key`(`eventId`),
  INDEX `referral_crm_outbox_sentAt_nextAttemptAt_idx`(`sentAt`, `nextAttemptAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
