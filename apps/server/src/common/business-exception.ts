import { HttpException, type HttpStatus } from '@nestjs/common';
import type { BusinessErrorCode } from '@fena/contracts';

export class BusinessException extends HttpException {
  constructor(
    code: BusinessErrorCode,
    status: HttpStatus,
    message: string,
  ) {
    super({ statusCode: status, code, message }, status);
  }
}
