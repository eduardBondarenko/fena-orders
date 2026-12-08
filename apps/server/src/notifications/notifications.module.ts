import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { EmailNotificationRenderer } from './email-notification-renderer.service.js';
import { EmailSender } from './email-sender.js';
import { OutboxNotificationService } from './outbox-notification.service.js';
import { OutboxService } from './outbox.service.js';
import { OutboxWorkerService } from './outbox-worker.service.js';
import { SimulatedEmailSender } from './simulated-email-sender.service.js';

@Module({
  imports: [PrismaModule],
  providers: [
    EmailNotificationRenderer,
    OutboxService,
    OutboxNotificationService,
    OutboxWorkerService,
    { provide: EmailSender, useClass: SimulatedEmailSender },
  ],
  exports: [OutboxWorkerService, OutboxNotificationService, OutboxService],
})
export class NotificationsModule {}
