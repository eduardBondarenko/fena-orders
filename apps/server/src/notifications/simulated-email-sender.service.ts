import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EmailSender,
  TemporaryEmailDeliveryError,
  type EmailMessage,
} from './email-sender.js';

@Injectable()
export class SimulatedEmailSender extends EmailSender {
  private readonly logger = new Logger(SimulatedEmailSender.name);
  private readonly simulatedFailures: number;
  private readonly preview: boolean;

  constructor(config: ConfigService) {
    super();
    this.simulatedFailures = this.readNonNegativeInteger(
      config,
      'EMAIL_SIMULATED_FAILURES',
      0,
    );
    this.preview = config.get<string>('EMAIL_PREVIEW') === 'true';
    if (this.preview && config.get<string>('NODE_ENV') !== 'development') {
      throw new Error('EMAIL_PREVIEW is only available in development');
    }
  }

  async send(message: EmailMessage): Promise<void> {
    if (this.preview) {
      this.logger.warn(
        `EMAIL PREVIEW ${JSON.stringify({
          deliveryId: message.deliveryId,
          template: message.template,
          to: message.to,
          subject: message.subject,
          text: message.text,
        })}`,
      );
    }
    if (message.attemptNumber <= this.simulatedFailures) {
      throw new TemporaryEmailDeliveryError();
    }
  }

  private readNonNegativeInteger(
    config: ConfigService,
    name: string,
    defaultValue: number,
  ): number {
    const raw = config.get<string>(name);
    const value = raw === undefined ? defaultValue : Number(raw);
    if (
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > 2_147_483_647
    ) {
      throw new Error(`${name} must be a non-negative 32-bit integer`);
    }
    return value;
  }
}
