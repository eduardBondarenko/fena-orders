import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

loadEnv({ path: resolve(process.cwd(), '../../.env') });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL must point to a dedicated local test database');
}

let testDatabase: URL;
try {
  testDatabase = new URL(testDatabaseUrl);
} catch {
  throw new Error('TEST_DATABASE_URL must be a valid PostgreSQL connection URL');
}

const databaseName = decodeURIComponent(testDatabase.pathname.slice(1));
if (
  !['postgres:', 'postgresql:'].includes(testDatabase.protocol) ||
  !['localhost', '127.0.0.1', '::1', '[::1]'].includes(testDatabase.hostname) ||
  !databaseName.endsWith('_test') ||
  process.env.NODE_ENV === 'production'
) {
  throw new Error(
    'TEST_DATABASE_URL must target a local database whose name ends in _test',
  );
}

process.env.DATABASE_URL = testDatabaseUrl;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    fileParallelism: false,
  },
});
