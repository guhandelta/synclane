import { describe, expect, it, vi } from 'vitest';
import { createSyncLaneBus, getSyncLaneBus } from '../bus.js';
import { runWithServerBus } from '../server.js';
import { createMVCCStore } from '../store.js';

describe('SyncLaneBus & SSR Isolation', () => {
  it('supports reuse vs replace store registration modes across MFEs', () => {
    const bus = createSyncLaneBus();

    const storeA = createMVCCStore({
      id: 'cart',
      initialState: { items: ['book'] },
      bus,
      registrationMode: 'reuse',
    });

    // Second MFE attempting to register the same ID with 'reuse' gets storeA
    const storeB = createMVCCStore({
      id: 'cart',
      initialState: { items: ['ignored'] },
      bus,
      registrationMode: 'reuse',
    });

    expect(storeB).toBe(storeA);
    expect(storeB.getState()).toEqual({ items: ['book'] });

    // Explicit 'replace' overwrites the registered instance
    const storeC = createMVCCStore({
      id: 'cart',
      initialState: { items: ['replaced'] },
      bus,
      registrationMode: 'replace',
    });

    expect(storeC).not.toBe(storeA);
    expect(bus.get('cart')).toBe(storeC);
  });

  it('handles out-of-order MFE mounting with onStoreAvailable', () => {
    const bus = createSyncLaneBus();
    const callback = vi.fn();

    // Consumer mounts BEFORE producer registers the store
    const unsubscribe = bus.onStoreAvailable<{ token: string }>('auth', callback);
    expect(callback).not.toHaveBeenCalled();

    const authStore = createMVCCStore({
      id: 'auth',
      initialState: { token: 'jwt-123' },
      bus,
    });

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(authStore);
    unsubscribe();

    // Late consumer invokes callback synchronously
    const lateCallback = vi.fn();
    bus.onStoreAvailable('auth', lateCallback);
    expect(lateCallback).toHaveBeenCalledWith(authStore);
  });

  it('isolates concurrent SSR requests via AsyncLocalStorage without leaking across requests', async () => {
    const [resultA, resultB] = await Promise.all([
      runWithServerBus(async () => {
        const store = createMVCCStore({
          id: 'session',
          initialState: { user: 'alice' },
        });
        await new Promise((r) => setTimeout(r, 15));
        return getSyncLaneBus().get<{ user: string }>('session')?.getState().user;
      }),
      runWithServerBus(async () => {
        const store = createMVCCStore({
          id: 'session',
          initialState: { user: 'bob' },
        });
        await new Promise((r) => setTimeout(r, 5));
        return getSyncLaneBus().get<{ user: string }>('session')?.getState().user;
      }),
    ]);

    expect(resultA).toBe('alice');
    expect(resultB).toBe('bob');

    // Outside runWithServerBus on Node SSR, getSyncLaneBus returns an isolated ephemeral bus
    expect(getSyncLaneBus().get('session')).toBeUndefined();
  });
});
