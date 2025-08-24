/*
  Warnings:

  - A unique constraint covering the columns `[merchantId,email]` on the table `Customer` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[merchantId,external_ref]` on the table `Customer` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[api_key_hash]` on the table `Merchant` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[merchantId,name]` on the table `Product` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[provider,provider_subscription_id]` on the table `Subscription` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "public"."Merchant_api_key_hash_idx";

-- CreateIndex
CREATE UNIQUE INDEX "Customer_merchantId_email_key" ON "public"."Customer"("merchantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_merchantId_external_ref_key" ON "public"."Customer"("merchantId", "external_ref");

-- CreateIndex
CREATE UNIQUE INDEX "Merchant_api_key_hash_key" ON "public"."Merchant"("api_key_hash");

-- CreateIndex
CREATE UNIQUE INDEX "Product_merchantId_name_key" ON "public"."Product"("merchantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_provider_provider_subscription_id_key" ON "public"."Subscription"("provider", "provider_subscription_id");
