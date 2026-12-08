import { beforeEach, describe, expect, it } from 'vitest';
import { useCartStore } from './cart-store.js';

const firstId = '00000000-0000-4000-8000-000000000101';
const secondId = '00000000-0000-4000-8000-000000000102';

describe('cart store', () => {
  beforeEach(() => {
    useCartStore.getState().clear();
  });

  it('adds, merges and removes products by ID', () => {
    expect(useCartStore.getState().add(firstId, 2)).toBe(true);
    expect(useCartStore.getState().add(firstId, 3)).toBe(true);
    expect(useCartStore.getState().lines).toEqual([{ productId: firstId, quantity: 5 }]);
    useCartStore.getState().remove(firstId);
    expect(useCartStore.getState().lines).toEqual([]);
  });

  it('enforces positive quantity, per-product quantity and cart line limits', () => {
    expect(useCartStore.getState().add(firstId, 0)).toBe(false);
    expect(useCartStore.getState().add(firstId, 101)).toBe(false);
    expect(useCartStore.getState().setQuantity(firstId, -1)).toBe(false);
    for (let index = 0; index < 50; index += 1) {
      const id = `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}`;
      expect(useCartStore.getState().add(id, 1)).toBe(true);
    }
    expect(useCartStore.getState().add(secondId, 1)).toBe(false);
  });

  it('persists cart IDs and quantities to versioned browser storage', () => {
    useCartStore.getState().add(firstId, 4);
    const stored = JSON.parse(localStorage.getItem('fena.cart.v1') ?? '{}') as {
      version: number;
      state: { lines: unknown };
    };
    expect(stored.version).toBe(1);
    expect(stored.state.lines).toEqual([{ productId: firstId, quantity: 4 }]);
    expect(JSON.stringify(stored.state)).not.toContain('price');
  });
});
