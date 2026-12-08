import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getOperationKey,
  resolveOperationKey,
  shouldRetainOperationKey,
} from './idempotency.js';
import { ApiError } from './client.js';

describe('idempotency operation keys', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('key-1').mockReturnValue('key-2') });
  });

  it('reuses the key for the same payload and replaces it for changed requests', () => {
    const request = { email: 'john@example.com', items: [{ productId: 'p1', quantity: 1 }] };
    expect(getOperationKey('order', request)).toBe('key-1');
    expect(getOperationKey('order', request)).toBe('key-1');
    expect(getOperationKey('order', { ...request, items: [{ productId: 'p1', quantity: 2 }] })).toBe('key-2');
  });

  it('clears resolved keys and retains only ambiguous failures', () => {
    getOperationKey('payment', { outcome: 'failure' });
    expect(shouldRetainOperationKey(new ApiError('offline', 0))).toBe(true);
    expect(shouldRetainOperationKey(new ApiError('server error', 500))).toBe(true);
    expect(shouldRetainOperationKey(new ApiError('bad request', 400))).toBe(false);
    resolveOperationKey('payment');
    expect(sessionStorage.getItem('fena.pending-mutations.v1')).toBeNull();
  });
});
