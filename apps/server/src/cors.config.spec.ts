import { describe, expect, it } from 'vitest';
import { getFrontendOrigin } from './cors.config.js';

describe('getFrontendOrigin', () => {
  it('requires an explicitly configured origin', () => {
    expect(() => getFrontendOrigin(undefined)).toThrow(
      'FRONTEND_URL must be configured',
    );
    expect(() => getFrontendOrigin('   ')).toThrow(
      'FRONTEND_URL must be configured',
    );
  });

  it('normalizes and returns an exact HTTP(S) origin', () => {
    expect(getFrontendOrigin(' https://shop.example.test/ ')).toBe(
      'https://shop.example.test',
    );
    expect(getFrontendOrigin('http://localhost:5173')).toBe(
      'http://localhost:5173',
    );
  });

  it('rejects URL paths, credentials, query strings, and non-web protocols', () => {
    for (const invalid of [
      'https://shop.example.test/store',
      'https://user:password@shop.example.test',
      'https://shop.example.test?debug=true',
      'file:///tmp/site',
    ]) {
      expect(() => getFrontendOrigin(invalid)).toThrow(
        'FRONTEND_URL must be a valid HTTP(S) origin',
      );
    }
  });
});
