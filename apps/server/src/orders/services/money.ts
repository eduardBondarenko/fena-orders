import { HttpStatus } from '@nestjs/common';

import { BusinessException } from '../../common/business-exception.js';

export const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

export interface Rational {
  numerator: bigint;
  denominator: bigint;
}

export function decimalToRational(value: string): Rational {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) {
    throw new BusinessException(
      'exchange_rate_unavailable',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Exchange rate is invalid',
    );
  }

  const [, sign, whole, fraction = '', exponentText = '0'] = match;
  const exponent = Number(exponentText);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
    throw new BusinessException(
      'exchange_rate_unavailable',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Exchange rate is invalid',
    );
  }

  let numerator = BigInt(`${whole}${fraction}`);
  if (sign === '-') numerator = -numerator;
  const scale = fraction.length - exponent;

  if (scale <= 0) {
    return {
      numerator: numerator * 10n ** BigInt(-scale),
      denominator: 1n,
    };
  }

  return {
    numerator,
    denominator: 10n ** BigInt(scale),
  };
}

export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError('HALF_UP rounding expects nonnegative values');
  }

  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export function assertPostgresBigint(value: bigint): bigint {
  if (value < 0n || value > POSTGRES_BIGINT_MAX) {
    throw new BusinessException(
      'amount_out_of_range',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Calculated amount is outside the supported range',
    );
  }
  return value;
}
