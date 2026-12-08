import { config } from 'dotenv';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { Country, Currency, ProductCategory } from '../src/generated/prisma/enums.js';

// Run from apps/server (including via prisma db seed).
config({ path: resolve(process.cwd(), '../../.env') });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const customers = [
  { name: 'John Smith', email: 'john@example.com', deliveryCountry: Country.GB, orderCurrency: Currency.GBP },
  { name: 'Emma Murphy', email: 'emma@example.com', deliveryCountry: Country.IE, orderCurrency: Currency.EUR },
  { name: 'Oliver Brown', email: 'oliver@example.com', deliveryCountry: Country.GB, orderCurrency: Currency.EUR },
  { name: 'Aoife Kelly', email: 'aoife@example.com', deliveryCountry: Country.IE, orderCurrency: Currency.GBP },
];

const products = [
  { id: '00000000-0000-4000-8000-000000000101', name: 'Office Chair', shortDescription: 'Adjustable ergonomic office chair.', category: ProductCategory.FURNITURE, inStock: 10, gbpMinor: 12000, eurMinor: 14000, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000102', name: 'Monitor', shortDescription: '27-inch display.', category: ProductCategory.ELECTRONICS, inStock: 5, gbpMinor: 25000, eurMinor: 29000, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000103', name: 'Standing Desk', shortDescription: 'Height-adjustable desk; GBP list price only.', category: ProductCategory.FURNITURE, inStock: 8, gbpMinor: 30000, eurMinor: null, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000104', name: 'Wireless Keyboard', shortDescription: 'Compact keyboard; EUR list price only.', category: ProductCategory.ELECTRONICS, inStock: 12, gbpMinor: null, eurMinor: 6000, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000105', name: 'Living Room Sofa', shortDescription: 'Supplier availability can be requested.', category: ProductCategory.FURNITURE, inStock: 0, gbpMinor: 75000, eurMinor: 87500, allowSellingWhenOutOfStock: true },
  { id: '00000000-0000-4000-8000-000000000106', name: 'Laptop', shortDescription: 'Currently unavailable.', category: ProductCategory.ELECTRONICS, inStock: 0, gbpMinor: 120000, eurMinor: 140000, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000107', name: 'Desk Lamp', shortDescription: 'Last unit; useful for concurrent purchase testing.', category: null, inStock: 1, gbpMinor: 1999, eurMinor: 2499, allowSellingWhenOutOfStock: false },
  { id: '00000000-0000-4000-8000-000000000108', name: 'Bookshelf', shortDescription: 'Limited stock; extra units can be requested.', category: ProductCategory.FURNITURE, inStock: 3, gbpMinor: 8000, eurMinor: 9500, allowSellingWhenOutOfStock: true },
];

const coupons = [
  { email: 'john@example.com', code: 'WELCOME10', discountPercentage: 10, category: null, maxUses: 1 },
  { email: 'john@example.com', code: 'FURNITURE15', discountPercentage: 15, category: ProductCategory.FURNITURE, maxUses: 1 },
  { email: 'john@example.com', code: 'EXPIRED20', discountPercentage: 20, category: null, maxUses: 1, expired: true },
  { email: 'john@example.com', code: 'USED10', discountPercentage: 10, category: null, maxUses: 1, usedCount: 1 },
  { email: 'emma@example.com', code: 'ELECTRONICS5', discountPercentage: 5, category: ProductCategory.ELECTRONICS, maxUses: 3 },
  { email: 'emma@example.com', code: 'PAST15', discountPercentage: 15, category: null, maxUses: 1, expiresAt: new Date('2020-01-01T00:00:00Z') },
  { email: 'oliver@example.com', code: 'EURO10', discountPercentage: 10, category: null, maxUses: 1 },
  { email: 'aoife@example.com', code: 'IRELAND5', discountPercentage: 5, category: null, maxUses: 2 },
];

const effectiveAt = new Date('2025-01-01T00:00:00Z');
const rates = [
  { baseCurrency: Currency.GBP, quoteCurrency: Currency.EUR, rate: '1.1700000000', source: 'mock', effectiveAt },
  { baseCurrency: Currency.EUR, quoteCurrency: Currency.GBP, rate: '0.8547008547', source: 'mock', effectiveAt },
];

async function main() {
  // Insert missing fixtures only. Never reset live stock, coupon usage or history.
  await prisma.$transaction(async (tx) => {
    const customerIds = new Map<string, string>();
    for (const customer of customers) {
      const record = await tx.customer.upsert({
        where: { email: customer.email }, create: customer, update: {},
      });
      customerIds.set(record.email, record.id);
    }
    for (const product of products) {
      await tx.product.upsert({ where: { id: product.id }, create: product, update: {} });
    }
    for (const { email, ...coupon } of coupons) {
      const customerId = customerIds.get(email);
      if (!customerId) throw new Error(`Missing seed customer: ${email}`);
      await tx.discountCoupon.upsert({
        where: { customerId_code: { customerId, code: coupon.code } },
        create: { ...coupon, customerId }, update: {},
      });
    }
    for (const rate of rates) {
      await tx.exchangeRate.upsert({
        where: { baseCurrency_quoteCurrency_effectiveAt: {
          baseCurrency: rate.baseCurrency, quoteCurrency: rate.quoteCurrency, effectiveAt: rate.effectiveAt,
        } },
        create: rate, update: {},
      });
    }
  }, { timeout: 30000 });
  console.log('Seed complete: 4 customer, 8 product, 8 coupon and 2 exchange-rate fixtures ensured.');
}

main()
  .catch((error: unknown) => { console.error('Seed failed:', error); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
