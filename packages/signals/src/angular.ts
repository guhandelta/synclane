import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createEpochSignalBridge } from './scheduler.js';
import type { SignalBridgeOptions } from './scheduler.js';

export interface AngularWritableSignalLike<T> {
  (): T;
  set(value: T): void;
  asReadonly?: () => () => T;
}

export interface AngularDestroyRefLike {
  onDestroy(callback: () => void): () => void;
}

export interface AngularPrimitives {
  signal<T>(
    initialValue: T,
    options?: { equal?: (a: T, b: T) => boolean },
  ): AngularWritableSignalLike<T>;
  destroyRef?: AngularDestroyRefLike;
}

export interface AngularStoreSignalOptions<TState, TSelected = TState>
  extends SignalBridgeOptions<TState, TSelected> {
  /** Angular 17+ primitives (`signal` and optional `inject(DestroyRef)`). */
  angular: AngularPrimitives;
}

export interface AngularStoreSignalHandle<TSelected> {
  /** Read-only Angular Signal getter (`() => TSelected`) updated without Zone.js thrashing. */
  readonly signal: () => TSelected;
  /** Pins the Angular Signal to the current MVCC epoch during a cross-MFE transition. */
  readonly pin: () => Unsubscribe;
  /** Manually disposes the subscription (also auto-registered with `destroyRef.onDestroy` if provided). */
  readonly dispose: Unsubscribe;
}

/**
 * Bridges an `@synclane/core` MVCC store into an Angular 17–20+ Signal with fine-grained
 * leaf tracking, transition coalescing, and automatic `DestroyRef` cleanup.
 */
export function createAngularStoreSignal<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options: AngularStoreSignalOptions<TState, TSelected>,
): AngularStoreSignalHandle<TSelected> {
  const { angular, ...bridgeOptions } = options;
  const bridge = createEpochSignalBridge<TState, TSelected>(store, bridgeOptions);

  const writable = angular.signal<TSelected>(bridge.read(), {
    equal: () => false, // Equality is already enforced by createEpochSignalBridge
  });

  const unsub = bridge.subscribe((next) => {
    writable.set(next);
  });

  const dispose: Unsubscribe = () => {
    unsub();
    bridge.dispose();
  };

  angular.destroyRef?.onDestroy(dispose);

  const readonlySignal = writable.asReadonly ? writable.asReadonly() : () => writable();

  return {
    signal: readonlySignal,
    pin: bridge.pin,
    dispose,
  };
}
