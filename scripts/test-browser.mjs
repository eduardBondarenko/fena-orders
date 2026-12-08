import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
config({ path: join(root, '.env') });

const testUrl = process.env.BROWSER_TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error(
    'BROWSER_TEST_DATABASE_URL must explicitly point to the local fena_orders_browser_test database.',
  );
}
if (process.env.NODE_ENV === 'production') {
  throw new Error('Browser tests cannot run with NODE_ENV=production.');
}

const testDatabase = new URL(testUrl);
const developmentDatabase = process.env.DATABASE_URL
  ? new URL(process.env.DATABASE_URL)
  : undefined;
const allowedHosts = new Set(['localhost', '127.0.0.1', '::1']);
const testDatabaseName = decodeURIComponent(testDatabase.pathname.slice(1));
if (
  testDatabase.protocol !== 'postgresql:' &&
  testDatabase.protocol !== 'postgres:'
) {
  throw new Error('BROWSER_TEST_DATABASE_URL must use PostgreSQL.');
}
if (!allowedHosts.has(testDatabase.hostname)) {
  throw new Error('Browser test database must be on the local machine.');
}
if (testDatabaseName !== 'fena_orders_browser_test') {
  throw new Error(
    'Browser tests require the dedicated database named fena_orders_browser_test.',
  );
}
if (
  developmentDatabase &&
  developmentDatabase.hostname === testDatabase.hostname &&
  developmentDatabase.port === testDatabase.port &&
  developmentDatabase.pathname === testDatabase.pathname
) {
  throw new Error('Browser tests cannot use the development database.');
}

const apiPort = '3100';
const webPort = '5174';
const runId = randomUUID();
const fixturePath = join(tmpdir(), `fena-browser-fixtures-${runId}.json`);
const appEnvironment = {
  ...process.env,
  DATABASE_URL: testUrl,
  BROWSER_TEST_DATABASE_URL: testUrl,
  BROWSER_TEST_FIXTURES_FILE: fixturePath,
  NODE_ENV: 'test',
  PORT: apiPort,
  API_HOST: '127.0.0.1',
  FRONTEND_URL: `http://127.0.0.1:${webPort}`,
  ORDER_EXPIRATION_MINUTES: '10',
  EXPIRATION_POLL_INTERVAL_MS: '100',
  OUTBOX_POLL_INTERVAL_MS: '100',
  OUTBOX_LEASE_MS: '5000',
  EMAIL_SIMULATED_FAILURES: '0',
  VITE_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
};

const children = [];
const secrets = [testUrl, testDatabase.password].filter(Boolean);
const redact = (value) =>
  secrets.reduce((text, secret) => text.split(secret).join('[REDACTED]'), value);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: options.env ?? appEnvironment,
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
  });
  if (result.stdout) process.stdout.write(redact(result.stdout));
  if (result.stderr) process.stderr.write(redact(result.stderr));
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status ?? 'unknown'}`);
  }
}

function startNode(args, cwd, label, env = appEnvironment) {
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  children.push(child);
  for (const [stream, output] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ]) {
    stream.setEncoding('utf8');
    stream.on('data', (data) => {
      for (const line of data.split(/(?<=\n)/)) {
        if (line) output.write(`[${label}] ${redact(line)}`);
      }
    });
  }
  child.once('error', (error) => {
    process.stderr.write(`[${label}] ${redact(error.message)}\n`);
  });
  return child;
}

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    new Promise((resolveExit) => child.once('exit', resolveExit)),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, timeoutMs)),
  ]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

async function stopStartedProcesses() {
  for (const child of [...children].reverse()) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await waitForExit(child);
  }
}

async function ensurePostgres() {
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const { Client } = pg;
  const client = new Client({ connectionString: adminUrl.toString() });
  try {
    await client.connect();
  } catch {
    const docker = spawnSync(
      'docker',
      ['compose', 'up', '-d', '--wait', 'postgres'],
      { cwd: root, stdio: 'inherit', windowsHide: true },
    );
    if (docker.status !== 0) {
      throw new Error(
        'Local PostgreSQL is unavailable and Docker Compose could not start it.',
      );
    }
    await client.connect();
  }

  try {
    const existing = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [testDatabaseName],
    );
    if (existing.rowCount === 0) {
      await client.query(`CREATE DATABASE "${testDatabaseName}"`);
    }
  } finally {
    await client.end();
  }
}

async function waitForHttp(url, predicate, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok && (await predicate(response))) return;
      lastError = new Error(`${label} returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(
    `${label} did not become ready: ${lastError instanceof Error ? lastError.message : 'unknown error'}`,
  );
}

try {
  await ensurePostgres();

  const prismaCli = join(root, 'node_modules', 'prisma', 'build', 'index.js');
  if (!existsSync(prismaCli)) throw new Error('Prisma CLI was not found.');

  run(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: join(root, 'apps', 'server'),
  });
  run(process.execPath, [prismaCli, 'db', 'seed'], {
    cwd: join(root, 'apps', 'server'),
  });
  run(
    process.execPath,
    ['--import', 'tsx', 'scripts/create-browser-fixtures.ts'],
    { cwd: join(root, 'apps', 'server') },
  );

  const serverRoot = join(root, 'apps', 'server');
  const webRoot = join(root, 'apps', 'web');
  run(
    process.execPath,
    [join(root, 'node_modules', '@nestjs', 'cli', 'bin', 'nest.js'), 'build'],
    { cwd: serverRoot },
  );
  startNode(['dist/main.js'], serverRoot, 'api');
  startNode(['dist/expiration-worker.main.js'], serverRoot, 'worker');
  startNode(
    [
      join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      webPort,
      '--strictPort',
    ],
    webRoot,
    'web',
  );

  await waitForHttp(
    `http://127.0.0.1:${apiPort}/api/health`,
    async (response) => {
      const body = await response.json();
      return body.status === 'ok' && body.database === 'connected';
    },
    'NestJS health check',
  );
  await waitForHttp(
    `http://127.0.0.1:${apiPort}/api/products`,
    async (response) => {
      const products = await response.json();
      return Array.isArray(products) && products.length >= 8;
    },
    'Real database product catalogue',
  );
  await waitForHttp(
    `http://127.0.0.1:${webPort}/`,
    async (response) => (await response.text()).includes('<div id="root">'),
    'Vite frontend',
  );

  run(
    process.execPath,
    [
      join(root, 'node_modules', '@playwright', 'test', 'cli.js'),
      'test',
      '--config',
      'playwright.config.ts',
    ],
    { cwd: root },
  );
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(
    `${error instanceof Error ? redact(error.message) : 'Browser test runner failed.'}\n`,
  );
} finally {
  await stopStartedProcesses();
  await unlink(fixturePath).catch(() => undefined);
}
