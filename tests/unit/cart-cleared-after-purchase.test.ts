import { describe, it, expect, beforeEach } from 'vitest';
import { clearPersistedCart, loadState } from '@/context/CartContext';
import { hasHandledOrder, markOrderHandled } from '@/lib/checkout';
import type { CartItem } from '@/types/cart';

const CART_KEY = 'gingerbros-cart';

function item(overrides: Partial<CartItem> = {}): CartItem {
  return {
    id: 'ginger-fizz',
    name: 'Ginger Fizz',
    price: 140,
    quantity: 1,
    ...overrides,
  } as CartItem;
}

beforeEach(() => {
  localStorage.clear();
});

describe('cart clearing after a completed purchase', () => {
  it('empties the persisted cart so the next page load does not resurrect it', () => {
    localStorage.setItem(CART_KEY, JSON.stringify({ items: [item(), item({ id: 'ginger-tea' })], isOpen: true }));

    clearPersistedCart();

    expect(loadState().items).toEqual([]);
    const raw = JSON.parse(localStorage.getItem(CART_KEY) ?? '{}');
    expect(raw.items).toEqual([]);
    expect(raw.isOpen).toBe(false);
  });

  it('keeps only subscription items when a mixed cart finishes its one-time leg', () => {
    localStorage.setItem(
      CART_KEY,
      JSON.stringify({
        items: [item(), item({ id: 'ginger-fizz-sub', isSubscription: true })],
        isOpen: false,
      }),
    );

    const remaining = clearPersistedCart((entry) => !!entry.isSubscription);

    expect(remaining.map((entry) => entry.id)).toEqual(['ginger-fizz-sub']);
    expect(loadState().items.map((entry) => entry.id)).toEqual(['ginger-fizz-sub']);
  });

  it('survives storage that throws (Safari private mode / blocked cookies)', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('storage disabled');
        },
        setItem() {
          throw new Error('storage disabled');
        },
        removeItem() {
          throw new Error('storage disabled');
        },
      },
    });

    expect(() => clearPersistedCart()).not.toThrow();
    expect(loadState().items).toEqual([]);

    if (original) Object.defineProperty(window, 'localStorage', original);
  });
});

describe('handled order marker', () => {
  it('remembers a session so a reload cannot clear or duplicate the order', () => {
    expect(hasHandledOrder('cs_test_1')).toBe(false);

    markOrderHandled('cs_test_1');

    expect(hasHandledOrder('cs_test_1')).toBe(true);
  });

  it('does not store the same session twice', () => {
    markOrderHandled('cs_test_1');
    markOrderHandled('cs_test_1');

    const stored = JSON.parse(localStorage.getItem('gbros-handled-orders') ?? '[]');
    expect(stored).toEqual(['cs_test_1']);
  });

  it('ignores corrupt storage instead of crashing the success page', () => {
    localStorage.setItem('gbros-handled-orders', '{{{not json');
    expect(hasHandledOrder('cs_test_1')).toBe(false);
    expect(() => markOrderHandled('cs_test_1')).not.toThrow();
    expect(hasHandledOrder('cs_test_1')).toBe(true);
  });
});
