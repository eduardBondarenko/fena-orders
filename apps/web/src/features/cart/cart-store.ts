import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface CartLine {
  productId: string;
  quantity: number;
}

interface CartState {
  lines: CartLine[];
  add: (productId: string, quantity: number) => boolean;
  setQuantity: (productId: string, quantity: number) => boolean;
  remove: (productId: string) => void;
  clear: () => void;
}

function isCartLine(value: unknown): value is CartLine {
  if (typeof value !== 'object' || value === null) return false;
  const line = value as Partial<CartLine>;
  return (
    typeof line.productId === 'string' &&
    /^[0-9a-f-]{36}$/i.test(line.productId) &&
    Number.isInteger(line.quantity) &&
    Number(line.quantity) > 0 &&
    Number(line.quantity) <= 100
  );
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      lines: [],
      add: (productId, quantity) => {
        const lines = get().lines;
        const index = lines.findIndex((line) => line.productId === productId);
        const nextQuantity = (index < 0 ? 0 : lines[index]!.quantity) + quantity;
        if (
          !Number.isInteger(quantity) ||
          quantity <= 0 ||
          nextQuantity > 100 ||
          (index < 0 && lines.length >= 50)
        ) {
          return false;
        }
        if (index < 0) set({ lines: [...lines, { productId, quantity }] });
        else {
          set({
            lines: lines.map((line, lineIndex) =>
              lineIndex === index ? { ...line, quantity: nextQuantity } : line,
            ),
          });
        }
        return true;
      },
      setQuantity: (productId, quantity) => {
        if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100) {
          return false;
        }
        set({
          lines: get().lines.map((line) =>
            line.productId === productId ? { ...line, quantity } : line,
          ),
        });
        return true;
      },
      remove: (productId) =>
        set({ lines: get().lines.filter((line) => line.productId !== productId) }),
      clear: () => set({ lines: [] }),
    }),
    {
      name: 'fena.cart.v1',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ lines: state.lines }),
      migrate: (persisted) => {
        if (
          typeof persisted !== 'object' ||
          persisted === null ||
          !('lines' in persisted) ||
          !Array.isArray(persisted.lines)
        ) {
          return { lines: [] };
        }
        const lines = persisted.lines.filter(isCartLine);
        const unique = new Map<string, CartLine>();
        for (const line of lines) {
          if (!unique.has(line.productId)) unique.set(line.productId, line);
        }
        return { lines: [...unique.values()].slice(0, 50) };
      },
      merge: (persisted, current) => {
        if (
          typeof persisted !== 'object' ||
          persisted === null ||
          !('lines' in persisted) ||
          !Array.isArray(persisted.lines)
        ) {
          return current;
        }
        return {
          ...current,
          lines: persisted.lines.filter(isCartLine).slice(0, 50),
        };
      },
    },
  ),
);
