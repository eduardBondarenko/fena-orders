import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ExpirationWorkerService } from './orders/services/expiration-worker.service.js';
import { OutboxWorkerService } from './notifications/outbox-worker.service.js';

const context = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn', 'log'],
});
const worker = context.get(ExpirationWorkerService);
const outboxWorker = context.get(OutboxWorkerService);
worker.start();
outboxWorker.start();

let shuttingDown = false;
const shutdown = async (): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    const stopped = await Promise.allSettled([
      worker.stop(),
      outboxWorker.stop(),
    ]);
    const failure = stopped.find(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );
    if (failure) throw failure.reason;
  } finally {
    await context.close();
  }
  if (process.connected) process.disconnect();
};

process.once('SIGINT', () => {
  void shutdown().catch(() => {
    process.exitCode = 1;
  });
});
process.once('SIGTERM', () => {
  void shutdown().catch(() => {
    process.exitCode = 1;
  });
});
process.on('message', (message: unknown) => {
  if (message === 'shutdown') {
    void shutdown().catch(() => {
      process.exitCode = 1;
    });
  }
});
