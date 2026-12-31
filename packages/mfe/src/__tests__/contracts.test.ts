import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { describe, expect, it, vi } from 'vitest';
import {
  SliceOwnershipError,
  SliceValidationError,
  createScopedMfeClient,
  defineSliceContract,
} from '../contracts.js';

interface AppState {
  auth: { userId: string | null };
  cart: { items: string[] };
}

const contracts = {
  auth: defineSliceContract<AppState, 'auth'>({
    slice: 'auth',
    owners: ['auth-shell'],
  }),
  cart: defineSliceContract<AppState, 'cart'>({
    slice: 'cart',
    owners: ['checkout-mfe'],
    validate: (next) =>
      Array.isArray(next.items) && next.items.length <= 5
        ? true
        : 'Cart cannot exceed 5 items',
  }),
};

describe('Monorepo Slice Ownership Contracts', () => {
  it('allows authorized MFEs to update owned slices and stamps sourceMfe automatically', () => {
    const store = createMVCCStore<AppState>({
      id: 'monorepo-app',
      initialState: { auth: { userId: null }, cart: { items: [] } },
      bus: createSyncLaneBus(),
    });

    const checkout = createScopedMfeClient(store, {
      mfeId: 'checkout-mfe',
      contracts,
    });

    expect(checkout.canMutate('cart')).toBe(true);
    expect(checkout.canMutate('auth')).toBe(false);

    const record = checkout.updateSlice('cart', (prev) => ({
      items: [...prev.items, 'sku-1'],
    }));

    expect(record.epoch).toBe(1);
    expect(record.meta.sourceMfe).toBe('checkout-mfe');
    expect(checkout.read((s) => s.cart.items)).toEqual(['sku-1']);
  });

  it('blocks unauthorized slice mutations with SliceOwnershipError or warning mode', () => {
    const store = createMVCCStore<AppState>({
      id: 'monorepo-guard',
      initialState: { auth: { userId: null }, cart: { items: [] } },
      bus: createSyncLaneBus(),
    });

    const strictCheckout = createScopedMfeClient(store, {
      mfeId: 'checkout-mfe',
      contracts,
      mode: 'throw',
    });

    expect(() =>
      strictCheckout.updateSlice('auth', { userId: 'hijacked' }),
    ).toThrow(SliceOwnershipError);
    expect(store.getHead().epoch).toBe(0);

    const warnSpy = vi.fn();
    const softCheckout = createScopedMfeClient(store, {
      mfeId: 'checkout-mfe',
      contracts,
      mode: 'warn',
      onWarn: warnSpy,
    });

    softCheckout.updateSlice('auth', { userId: 'hijacked' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().auth.userId).toBeNull();
  });

  it('enforces runtime slice validators with SliceValidationError before committing', () => {
    const store = createMVCCStore<AppState>({
      id: 'monorepo-validate',
      initialState: { auth: { userId: null }, cart: { items: [] } },
      bus: createSyncLaneBus(),
    });

    const checkout = createScopedMfeClient(store, {
      mfeId: 'checkout-mfe',
      contracts,
    });

    expect(() =>
      checkout.updateSlice('cart', { items: ['1', '2', '3', '4', '5', '6'] }),
    ).toThrow(SliceValidationError);
    expect(store.getHead().epoch).toBe(0);
  });
});
