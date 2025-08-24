"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const prisma_1 = require("../src/generated/prisma");
const prisma = new prisma_1.PrismaClient();
async function main() {
    const merchant = await prisma.merchant.upsert({
        where: { id: 'seed-merchant' },
        update: {},
        create: {
            id: 'seed-merchant',
            name: 'Seed Merchant',
            api_key_hash: 'dev-key-hash',
            webhook_url: 'http://localhost:4000/webhooks/geotreasury',
            ubi_percent: new prisma_1.Prisma.Decimal('0.02'),
            merchant_payout_address: 'addr_test1qpayout',
            ubi_treasury_address: 'addr_test1qubi',
            metadata: { env: 'dev' },
        },
    });
    const product = await prisma.product.upsert({
        where: { id: 'seed-product' },
        update: {},
        create: {
            id: 'seed-product',
            merchantId: merchant.id,
            name: 'Pro Subscription',
            description: 'Monthly subscription tier',
            active: true,
            entitlements_default: { features: ['feature:a', 'feature:b'] },
        },
    });
    const price = await prisma.price.upsert({
        where: { id: 'seed-price' },
        update: {},
        create: {
            id: 'seed-price',
            productId: product.id,
            active: true,
            amount_base_units: BigInt(1000000),
            interval: 'month',
            token_policy_id: 'policy123',
            token_asset_name_hex: '5553444d',
            token_decimals: 6,
            tax_inclusive: false,
        },
    });
    await prisma.customer.upsert({
        where: { id: 'seed-cust' },
        update: {},
        create: {
            id: 'seed-cust',
            merchantId: merchant.id,
            email: 'user@example.com',
            external_ref: 'ext-001',
        },
    });
    console.log('Seed completed. Merchant:', merchant.id, 'Product:', product.id, 'Price:', price.id);
}
main()
    .catch((e) => {
    console.error(e);
    process.exit(1);
})
    .finally(async () => {
    await prisma.$disconnect();
});
//# sourceMappingURL=seed.js.map