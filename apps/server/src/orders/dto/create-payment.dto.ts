import { IsIn, IsString } from 'class-validator';
import type { PaymentOutcome } from '@fena/contracts';

export class CreatePaymentDto {
  @IsString()
  @IsIn(['success', 'failure'])
  outcome!: PaymentOutcome;
}
