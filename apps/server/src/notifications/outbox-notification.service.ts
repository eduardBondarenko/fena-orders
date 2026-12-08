import { Injectable, Logger } from '@nestjs/common';
import {
  EmailSender,
  PermanentNotificationError,
  TemporaryEmailDeliveryError,
} from './email-sender.js';
import { EmailNotificationRenderer } from './email-notification-renderer.service.js';
import { OutboxService } from './outbox.service.js';

@Injectable()
export class OutboxNotificationService {
  private readonly logger = new Logger(OutboxNotificationService.name);

  constructor(
    private readonly outbox: OutboxService,
    private readonly renderer: EmailNotificationRenderer,
    private readonly sender: EmailSender,
  ) {}

  async processNext(eventId?: string): Promise<boolean> {
    const event = await this.outbox.claimNext(eventId);
    if (!event) return false;

    let rendered;
    try {
      rendered = this.renderer.render(event.eventType, event.payload);
    } catch (error: unknown) {
      const permanent = error instanceof PermanentNotificationError;
      const result = await this.outbox.fail(event, error, permanent);
      const template =
        event.eventType === 'ORDER_PAID' || event.eventType === 'order_paid'
          ? 'order_paid_confirmation'
          : event.eventType === 'BACKORDER_REQUEST_CREATED' ||
              event.eventType === 'backorder_request_created'
            ? 'backorder_request_confirmation'
            : 'unsupported';
      this.logResult(
        event.id,
        event.eventType,
        template,
        event.attempts,
        result.updated ? (result.terminal ? 'failed_permanent' : 'retry') : 'ownership_lost',
      );
      return true;
    }

    try {
      await this.sender.send({
        deliveryId: event.id,
        template: rendered.template,
        to: rendered.to,
        subject: rendered.subject,
        text: rendered.text,
        attemptNumber: event.attempts,
      });
    } catch (error: unknown) {
      const permanent = error instanceof PermanentNotificationError;
      const failure = await this.outbox.fail(event, error, permanent);
      this.logResult(
        event.id,
        event.eventType,
        rendered.template,
        event.attempts,
        !failure.updated
          ? 'ownership_lost'
          : failure.terminal
            ? permanent
              ? 'failed_permanent'
              : 'failed_exhausted'
            : 'retry',
      );
      if (!(error instanceof TemporaryEmailDeliveryError) && !permanent) {
        this.logger.error(
          `Notification sender error ${JSON.stringify({
            eventId: event.id,
            eventType: event.eventType,
            template: rendered.template,
            attemptNumber: event.attempts,
            deliveryResult: 'retry',
          })}`,
        );
      }
      return true;
    }

    const completed = await this.outbox.complete(event);
    this.logResult(
      event.id,
      event.eventType,
      rendered.template,
      event.attempts,
      completed ? 'delivered' : 'ownership_lost',
    );
    return true;
  }

  private logResult(
    eventId: string,
    eventType: string,
    template: string,
    attemptNumber: number,
    deliveryResult: string,
  ): void {
    this.logger.log(
      `Outbox notification ${JSON.stringify({
        eventId,
        eventType,
        template,
        attemptNumber,
        deliveryResult,
      })}`,
    );
  }
}
