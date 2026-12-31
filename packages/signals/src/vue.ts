import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createEpochSignalBridge } from './scheduler.js';
import type { SignalBridgeOptions } from './scheduler.js';

export interface VueShallowRefLike<T> {
  value: T;
}

export interface VuePrimitives {
  shallowRef<T>(value: T): VueShallowRefLike<T>;
  onScopeDispose?: (fn: () => void) => void;
}

export interface VueStoreRefOptions<TState, TSelected = TState>
  extends SignalBridgeOptions<TState, TSelected> {
  /** Vue 3 primitives (`import { shallowRef, onScopeDispose } from 'vue'`). */
  vue: VuePrimitives;
}

export interface VueStoreRefHandle<TSelected> {
  /** Reactive Vue `ShallowRef<TSelected>` updated on the configured SyncLane. */
  readonly ref: Readonly<VueShallowRefLike<TSelected>>;
  /** Pins the Vue ref to the current MVCC epoch during a coordinated cross-MFE transition. */
  readonly pin: () => Unsubscribe;
  /** Manually disposes the subscription (also wired automatically to `onScopeDispose` if provided). */
  readonly dispose: Unsubscribe;
}

/**
 * Bridges an `@synclane/core` MVCC store into a Vue 3 `shallowRef` with automatic
 * `onScopeDispose` cleanup and transition-aware coalescing.
 */
export function createVueStoreRef<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options: VueStoreRefOptions<TState, TSelected>,
): VueStoreRefHandle<TSelected> {
  const { vue, ...bridgeOptions } = options;
  const bridge = createEpochSignalBridge<TState, TSelected>(store, bridgeOptions);

  const stateRef = vue.shallowRef<TSelected>(bridge.read());
  const unsub = bridge.subscribe((next) => {
    stateRef.value = next;
  });

  const dispose: Unsubscribe = () => {
    unsub();
    bridge.dispose();
  };

  vue.onScopeDispose?.(dispose);

  return {
    ref: stateRef,
    pin: bridge.pin,
    dispose,
  };
}
