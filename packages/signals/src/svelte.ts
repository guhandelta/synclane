import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createEpochSignalBridge } from './scheduler.js';
import type { SignalBridgeOptions } from './scheduler.js';

/**
 * Standard Svelte Readable Store contract (`$store` auto-subscription syntax in Svelte 4 & 5).
 */
export interface SvelteReadableStore<T> {
  subscribe(run: (value: T) => void): Unsubscribe;
  /** Pins the store view to the current MVCC epoch during a coordinated cross-MFE transition. */
  pin(): Unsubscribe;
  /** Disposes the underlying MVCC bridge. */
  dispose: Unsubscribe;
}

/**
 * Creates a Svelte Readable Store (`$store` compatible) backed by `@synclane/core`'s
 * transition-aware MVCC signal bridge.
 */
export function createSvelteStore<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options?: SignalBridgeOptions<TState, TSelected>,
): SvelteReadableStore<TSelected> {
  const bridge = createEpochSignalBridge<TState, TSelected>(store, options);

  const subscribe = (run: (value: TSelected) => void): Unsubscribe => {
    run(bridge.read());
    return bridge.subscribe((next) => run(next));
  };

  return {
    subscribe,
    pin: bridge.pin,
    dispose: bridge.dispose,
  };
}

export interface SvelteRuneOptions<TState, TSelected = TState>
  extends SignalBridgeOptions<TState, TSelected> {
  /** Setter callback that updates a Svelte 5 `$state` rune (e.g. `(v) => { count = v; }`). */
  set: (next: NoInfer<TSelected>) => void;
}

export interface SvelteRuneBinding<TSelected> {
  /** Initial snapshot value to seed `let state = $state(binding.initial)`. */
  readonly initial: TSelected;
  /** Pins the rune bridge to the current MVCC epoch. */
  readonly pin: () => Unsubscribe;
  /** Detaches the MVCC subscription (call inside Svelte 5 `$effect` cleanup). */
  readonly dispose: Unsubscribe;
}

/**
 * Binds an MVCC store to a Svelte 5 `$state` rune setter with transition coalescing.
 */
export function bindSvelteRune<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options: SvelteRuneOptions<TState, TSelected>,
): SvelteRuneBinding<TSelected> {
  const bridge = createEpochSignalBridge<TState, TSelected>(store, options);
  const initial = bridge.read();
  const unsub = bridge.subscribe((next) => options.set(next));

  const dispose: Unsubscribe = () => {
    unsub();
    bridge.dispose();
  };

  return { initial, pin: bridge.pin, dispose };
}
