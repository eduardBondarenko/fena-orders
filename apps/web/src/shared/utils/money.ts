import type { Currency } from '@fena/contracts';

export function formatMinor(
  amountMinor: string,
  currency: Currency,
  locale = 'en-GB',
): string {
  if (!/^(0|[1-9]\d*)$/.test(amountMinor)) {
    throw new TypeError('Minor amount must be a non-negative integer string');
  }
  const amount = BigInt(amountMinor);
  const major = amount / 100n;
  const fraction = (amount % 100n).toString().padStart(2, '0');
  const majorFormatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(major);
  const symbol = currency === 'GBP' ? '£' : '€';
  return `${symbol}${majorFormatted}.${fraction}`;
}

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
