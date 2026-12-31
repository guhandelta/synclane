import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createEpochSignalBridge } from './scheduler.js';
import type { SignalBridgeOptions } from './scheduler.js';

export interface SolidPrimitives {
  createSignal<T>(
    value: T,
    options?: { equals?: false | ((prev: T, next: T) => boolean) },
  ): readonly [() => T, (next: T | ((prev: T) => T)) => T];
  onCleanup?: (fn: () => void) => void;
  startTransition?: (fn: () => void) => Promise<void> | void;
}

export interface SolidStoreSignalOptions<TState, TSelected = TState>
  extends Omit<SignalBridgeOptions<TState, TSelected>, 'scheduleTransition'> {
  /** SolidJS primitives (`import { createSignal, onCleanup, startTransition } from 'solid-js'`). */
  solid: SolidPrimitives;
}

export interface SolidStoreSignalControls {
  /** Pins the signal to the current MVCC epoch during a coordinated cross-MFE transition. */
  readonly pin: () => Unsubscribe;
  /** Manually disposes the store subscription (called automatically if `solid.onCleanup` is provided). */
  readonly dispose: Unsubscribe;
}

/**
 * Bridges an `@synclane/core` MVCC store into a SolidJS reactive accessor with optional
 * Solid `startTransition` scheduling and automatic `onCleanup` disposal.
 */
export function createSolidStoreSignal<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options: SolidStoreSignalOptions<TState, TSelected>,
): readonly [() => TSelected, SolidStoreSignalControls] {
  const { solid, ...bridgeOptions } = options;

  const bridge = createEpochSignalBridge<TState, TSelected>(store, {
    ...bridgeOptions,
    ...(solid.startTransition
      ? {
          scheduleTransition: (fn) => {
            void solid.startTransition?.(fn);
          },
        }
      : {}),
  });

  const [get, set] = solid.createSignal<TSelected>(bridge.read(), {
    equals: false, // Equality is already enforced by createEpochSignalBridge
  });

  const unsub = bridge.subscribe((next) => {
    set(() => next);
  });

  const dispose: Unsubscribe = () => {
    unsub();
    bridge.dispose();
  };

  solid.onCleanup?.(dispose);

  return [get, { pin: bridge.pin, dispose }] as const;
}
