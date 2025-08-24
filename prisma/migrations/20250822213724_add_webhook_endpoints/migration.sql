-- CreateEnum
CREATE TYPE "public"."WebhookEndpointStatus" AS ENUM ('active', 'revoked');

-- CreateTable
CREATE TABLE "public"."WebhookEndpoint" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "secret_ciphertext" TEXT NOT NULL,
    "last_four" TEXT NOT NULL,
    "status" "public"."WebhookEndpointStatus" NOT NULL DEFAULT 'active',
    "replay_window_ms" INTEGER NOT NULL DEFAULT 300000,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),

    CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WebhookEndpoint_merchantId_status_idx" ON "public"."WebhookEndpoint"("merchantId", "status");

-- CreateIndex
CREATE INDEX "WebhookEndpoint_merchantId_url_idx" ON "public"."WebhookEndpoint"("merchantId", "url");

-- AddForeignKey
ALTER TABLE "public"."WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "public"."Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
