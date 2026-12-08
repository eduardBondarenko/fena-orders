export interface EmailMessage {
  deliveryId: string;
  template: string;
  to: string;
  subject: string;
  text: string;
  attemptNumber: number;
}

export abstract class EmailSender {
  abstract send(message: EmailMessage): Promise<void>;
}

export class TemporaryEmailDeliveryError extends Error {
  constructor() {
    super('Simulated temporary email delivery failure');
    this.name = 'TemporaryEmailDeliveryError';
  }
}

export class PermanentNotificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentNotificationError';
  }
}
