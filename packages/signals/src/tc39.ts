import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createEpochSignalBridge } from './scheduler.js';
import type { SignalBridgeOptions } from './scheduler.js';

/**
 * Structural subset of the TC39 Signals proposal `Signal.State<T>` (compatible with `signal-polyfill`).
 */
export interface TC39StateSignalLike<T> {
  get(): T;
  set(value: T): void;
}

export interface TC39SignalConstructor {
  new <T>(
    initialValue: T,
    options?: { equals?: (a: T, b: T) => boolean },
  ): TC39StateSignalLike<T>;
}

export interface TC39StoreSignalOptions<TState, TSelected = TState>
  extends SignalBridgeOptions<TState, TSelected> {
  /**
   * Optional TC39 `Signal.State` constructor (e.g. from `signal-polyfill` or native `Signal.State`).
   * Falls back to a minimal TC39-compatible `{ get(), set() }` state container when omitted.
   */
  StateConstructor?: TC39SignalConstructor;
}

export interface TC39StoreSignalHandle<TSelected> {
  /** Read-only view exposing TC39 `.get()`. */
  readonly signal: { readonly get: () => TSelected };
  /** Pins the TC39 signal to the current MVCC epoch. */
  readonly pin: () => Unsubscribe;
  /** Disposes the underlying MVCC subscription. */
  readonly dispose: Unsubscribe;
}

function createFallbackTC39State<T>(initial: T): TC39StateSignalLike<T> {
  let value = initial;
  return {
    get: () => value,
    set: (next: T) => {
      value = next;
    },
  };
}

/**
 * Bridges an `@synclane/core` MVCC store into a TC39 Signals `Signal.State<T>` container
 * with transition-aware coalescing and cross-MFE epoch pinning.
 */
export function createTC39StoreSignal<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options?: TC39StoreSignalOptions<TState, TSelected>,
): TC39StoreSignalHandle<TSelected> {
  const { StateConstructor, ...bridgeOptions } = options ?? {};
  const bridge = createEpochSignalBridge<TState, TSelected>(store, bridgeOptions);

  const stateSignal = StateConstructor
    ? new StateConstructor<TSelected>(bridge.read())
    : createFallbackTC39State<TSelected>(bridge.read());

  const unsub = bridge.subscribe((next) => {
    stateSignal.set(next);
  });

  const dispose: Unsubscribe = () => {
    unsub();
    bridge.dispose();
  };

  return {
    signal: { get: () => stateSignal.get() },
    pin: bridge.pin,
    dispose,
  };
}
