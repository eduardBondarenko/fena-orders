import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { Country, Currency, ProductCategory } from '../src/generated/prisma/enums.js';

const connectionString = process.env.BROWSER_TEST_DATABASE_URL;
const fixturePath = process.env.BROWSER_TEST_FIXTURES_FILE;
if (!connectionString || !fixturePath) {
  throw new Error('Browser test database and fixture output path are required.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});
const runId = randomUUID().replaceAll('-', '').slice(0, 12);
const email = `browser-${runId}@example.test`;
const euroEmail = `browser-eur-${runId}@example.test`;
const couponCode = `PW-${runId.toUpperCase()}`;
const customer = await prisma.customer.create({
  data: {
    name: `Browser Test ${runId}`,
    email,
    deliveryCountry: Country.GB,
    orderCurrency: Currency.GBP,
  },
});
const euroCustomer = await prisma.customer.create({
  data: {
    name: `Browser Euro ${runId}`,
    email: euroEmail,
    deliveryCountry: Country.IE,
    orderCurrency: Currency.EUR,
  },
});
const products = {
  purchase: await createProduct('Purchase', 10_000, 10),
  retry: await createProduct('Payment retry', 8_000, 3),
  refund: await createProduct('Refund', 12_345, 3),
  expiration: await createProduct('Expiration', 5_999, 2),
  backorder: await createProduct('Backorder', 75_000, 0, true),
  conversion: await createProduct('Converted price', 30_000, 3, false, null),
};
await prisma.discountCoupon.create({
  data: {
    customerId: customer.id,
    code: couponCode,
    discountPercentage: 10,
    maxUses: 10,
  },
});

await writeFile(
  fixturePath,
  JSON.stringify({ email, euroEmail, couponCode, products }),
  { encoding: 'utf8', flag: 'wx' },
);
await prisma.$disconnect();

async function createProduct(
  label: string,
  gbpMinor: number,
  inStock: number,
  allowSellingWhenOutOfStock = false,
  eurMinor: number | null = 14_000,
) {
  const id = randomUUID();
  const name = `Browser ${runId} ${label}`;
  await prisma.product.create({
    data: {
      id,
      name,
      shortDescription: `Isolated browser test fixture: ${label}.`,
      category: ProductCategory.FURNITURE,
      inStock,
      gbpMinor,
      eurMinor,
      allowSellingWhenOutOfStock,
    },
  });
  return { id, name };
}
