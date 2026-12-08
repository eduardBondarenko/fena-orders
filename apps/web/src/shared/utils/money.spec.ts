import { describe, expect, it } from 'vitest';
import { formatMinor } from './money.js';

describe('formatMinor', () => {
  it('formats integer strings without converting through floating point', () => {
    expect(formatMinor('25920', 'GBP')).toBe('£259.20');
    expect(formatMinor('0', 'EUR')).toBe('€0.00');
    expect(formatMinor('900719925474099312345', 'GBP')).toBe(
      '£9,007,199,254,740,993,123.45',
    );
  });

  it('rejects invalid monetary strings', () => {
    expect(() => formatMinor('-1', 'GBP')).toThrow(TypeError);
    expect(() => formatMinor('1.5', 'GBP')).toThrow(TypeError);
  });
});
