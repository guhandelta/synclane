import { createSyncLaneBus } from '@synclane/core';
import type { TelemetryEvent } from '@synclane/core';
import { describe, expect, it } from 'vitest';
import { wrapRedux } from '../redux.js';
import type { ReduxStoreLike } from '../redux.js';
import { wrapZustand } from '../zustand.js';
import type { ZustandStoreLike } from '../zustand.js';

function createMockZustand<T>(initial: T): ZustandStoreLike<T> {
  let state = initial;
  const listeners = new Set<(state: T, prev: T) => void>();
  return {
    getState: () => state,
    setState: (partial, replace) => {
      const prev = state;
      const next =
        typeof partial === 'function'
          ? (partial as (s: T) => T | Partial<T>)(prev)
          : partial;
      state = replace ? (next as T) : ({ ...prev, ...(next as Partial<T>) } as T);
      for (const l of listeners) l(state, prev);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createMockRedux<T, A extends { type: string }>(
  initial: T,
  reducer: (state: T, action: A) => T,
): ReduxStoreLike<T, A> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    dispatch: (action) => {
      state = reducer(state, action);
      for (const l of listeners) l();
      return action;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

describe('wrapZustand & wrapRedux MVCC adapters', () => {
  it('bidirectionally syncs Zustand writes and SyncLane commits without looping', () => {
    const bus = createSyncLaneBus();
    const events: TelemetryEvent[] = [];
    bus.attachTelemetry((e) => events.push(e));

    const zustand = createMockZustand({ count: 0, filter: 'all' });
    const { store, dispose } = wrapZustand(zustand, {
      id: 'zustand-cart',
      bus,
      externalSourceMfe: 'legacy-mfe',
    });

    // Legacy Zustand mutation -> mints MVCC epoch 1
    zustand.setState({ count: 5 });
    expect(store.getHead().epoch).toBe(1);
    expect(store.getState()).toEqual({ count: 5, filter: 'all' });
    expect(store.getHead().meta.sourceMfe).toBe('legacy-mfe');

    // SyncLane commit -> mirrors back to Zustand without double-committing
    store.commit((s) => ({ ...s, filter: 'active' }), {
      sourceMfe: 'catalog-mfe',
      lane: 'transition',
    });
    expect(store.getHead().epoch).toBe(2);
    expect(zustand.getState()).toEqual({ count: 5, filter: 'active' });

    // Clean disposal stops further sync
    dispose();
    zustand.setState({ count: 99 });
    expect(store.getHead().epoch).toBe(2);
  });

  it('captures legacy Redux dispatches and tags dispatchInLane metadata on MVCC commits', () => {
    const bus = createSyncLaneBus();
    type Action = { type: 'INC'; by: number };
    const redux = createMockRedux({ total: 10 }, (s, a: Action) =>
      a.type === 'INC' ? { total: s.total + a.by } : s,
    );

    const { store, dispatchInLane, dispose } = wrapRedux(redux, {
      id: 'redux-totals',
      bus,
      externalSourceMfe: 'legacy-redux',
    });

    // Legacy dispatch -> epoch 1 tagged as external
    redux.dispatch({ type: 'INC', by: 5 });
    expect(store.getHead().epoch).toBe(1);
    expect(store.getState()).toEqual({ total: 15 });
    expect(store.getHead().meta.sourceMfe).toBe('legacy-redux');

    // Lane-aware dispatch -> epoch 2 tagged with custom sourceMfe & lane
    dispatchInLane(
      { type: 'INC', by: 10 },
      { sourceMfe: 'checkout-mfe', lane: 'transition', reason: 'apply-promo' },
    );
    expect(store.getHead().epoch).toBe(2);
    expect(store.getState()).toEqual({ total: 25 });
    expect(store.getHead().meta.sourceMfe).toBe('checkout-mfe');
    expect(store.getHead().meta.lane).toBe('transition');
    expect(store.getHead().meta.reason).toBe('apply-promo');

    dispose();
    redux.dispatch({ type: 'INC', by: 100 });
    expect(store.getHead().epoch).toBe(2);
  });
});
