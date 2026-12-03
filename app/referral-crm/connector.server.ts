import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import db from "../db.server";

type DbClient = PrismaClient | Prisma.TransactionClient;

export type ReferralCrmEventType =
  | "APP_INSTALLED"
  | "APP_UNINSTALLED"
  | "INSTALLATION_RECONCILED"
  | "SUBSCRIPTION_RECONCILED";

type EventData = Record<string, string | number | boolean | null | undefined>;

const config = () => ({
  baseUrl: process.env.REFERRAL_CRM_BASE_URL?.replace(/\/$/, ""),
  appId: process.env.REFERRAL_CRM_APP_ID,
  keyId: process.env.REFERRAL_CRM_KEY_ID,
  secret: process.env.REFERRAL_CRM_SECRET,
});

export const isReferralCrmConfigured = () => {
  const value = config();
  return Boolean(value.baseUrl && value.appId && value.keyId && value.secret);
};

export async function queueReferralCrmEvent(
  client: DbClient,
  input: {
    eventType: ReferralCrmEventType;
    shopDomain: string;
    installationId?: string | null;
    eventTimestamp?: Date;
    data?: EventData;
  },
) {
  const { appId } = config();
  if (!appId) return null;
  const eventId = randomUUID();
  const data = Object.fromEntries(
    Object.entries(input.data ?? {}).filter(([, value]) => value !== undefined),
  );
  const payload = {
    eventId,
    eventType: input.eventType,
    appId,
    shopDomain: input.shopDomain,
    ...(input.installationId ? { installationId: input.installationId } : {}),
    eventTimestamp: (input.eventTimestamp ?? new Date()).toISOString(),
    data,
  };
  return client.referralCrmOutbox.create({
    data: {
      eventId,
      eventType: input.eventType,
      payload: payload as Prisma.InputJsonValue,
    },
  });
}

const sign = (secret: string, timestamp: string, body: string) =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");

export async function flushReferralCrmOutbox(limit = 50) {
  const value = config();
  if (!value.baseUrl || !value.appId || !value.keyId || !value.secret) {
    return { processed: 0, sent: 0, failed: 0, configured: false };
  }
  const records = await db.referralCrmOutbox.findMany({
    where: { sentAt: null, nextAttemptAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  let sent = 0;
  let failed = 0;
  for (const record of records) {
    const body = JSON.stringify(record.payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    try {
      const response = await fetch(`${value.baseUrl}/api/integrations/shopify/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-crm-app-id": value.appId,
          "x-crm-key-id": value.keyId,
          "x-crm-timestamp": timestamp,
          "x-crm-signature": sign(value.secret, timestamp, body),
        },
        body,
      });
      if (!response.ok) throw new Error(`CRM returned HTTP ${response.status}: ${await response.text()}`);
      await db.referralCrmOutbox.update({
        where: { id: record.id },
        data: { sentAt: new Date(), attempts: { increment: 1 }, lastError: null },
      });
      sent += 1;
    } catch (error) {
      const attempts = record.attempts + 1;
      const retrySeconds = Math.min(3600, 2 ** Math.min(attempts, 10));
      await db.referralCrmOutbox.update({
        where: { id: record.id },
        data: {
          attempts,
          nextAttemptAt: new Date(Date.now() + retrySeconds * 1000),
          lastError: error instanceof Error ? error.message : "CRM synchronization failed",
        },
      });
      failed += 1;
    }
  }
  return { processed: records.length, sent, failed, configured: true };
}

export function verifyReconciliationToken(header: string | null) {
  const expected = process.env.REFERRAL_CRM_RECONCILIATION_TOKEN;
  const provided = header?.startsWith("Bearer ") ? header.slice(7) : "";
  if (!expected || !provided) return false;
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}
