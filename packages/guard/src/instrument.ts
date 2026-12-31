import { useRef, useSyncExternalStore as reactUseSyncExternalStore } from 'react';
import { createGuardCollector } from './collector.js';
import type { GuardCollector } from './collector.js';

export type UseSyncExternalStoreFn = typeof reactUseSyncExternalStore;

const DEFAULT_COLLECTOR_SYMBOL = Symbol.for('@synclane/guard:collector:v1');

/**
 * Returns the shared default `GuardCollector` anchored on `globalThis` so
 * Vite-instrumented `useSyncExternalStore` calls across MFEs report to one stream.
 */
export function getDefaultGuardCollector(): GuardCollector {
  const g = globalThis as Record<symbol, GuardCollector | undefined>;
  let collector = g[DEFAULT_COLLECTOR_SYMBOL];
  if (!collector) {
    collector = createGuardCollector();
    g[DEFAULT_COLLECTOR_SYMBOL] = collector;
  }
  return collector;
}

export interface GuardedStoreHookOptions {
  /** Optional call-site label injected by `@synclane/guard/vite`. */
  callSite?: string;
}

/**
 * Pure non-hook detector useful in unit tests and custom wrappers to check whether
 * a `getSnapshot()` function violates React's caching invariant (`Object.is(a, b)`).
 */
export function probeSnapshotStability<T>(
  getSnapshot: () => T,
  collector: GuardCollector,
  callSite?: string,
): T {
  const first = getSnapshot();
  const second = getSnapshot();
  if (!Object.is(first, second)) {
    const blame = collector.getLastCommit();
    collector.record({
      type: 'fresh_snapshot_ref',
      ...(blame ? { storeId: blame.storeId, epoch: blame.epoch, sourceMfe: blame.meta.sourceMfe } : {}),
      ...(callSite ? { callSite } : {}),
      message: `getSnapshot() returned a fresh object reference across back-to-back reads${callSite ? ` at ${callSite}` : ''}. Wrap with createStableSnapshot() or cache the snapshot.`,
    });
  }
  return first;
}

/**
 * Creates an instrumented drop-in replacement for React's `useSyncExternalStore`
 * that detects:
 * 1. Fresh-reference `getSnapshot` caching violations
 * 2. Unstable inline `subscribe` functions causing subscription thrash
 * 3. Mid-transition snapshot mutations correlated with cross-MFE blame traces
 */
export function createGuardedSyncExternalStore(
  rawUseSyncExternalStore: UseSyncExternalStoreFn = reactUseSyncExternalStore,
  collector: GuardCollector = getDefaultGuardCollector(),
) {
  return function useGuardedSyncExternalStore<Snapshot>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => Snapshot,
    getServerSnapshot?: () => Snapshot,
    options?: GuardedStoreHookOptions,
  ): Snapshot {
    const prevSubscribeRef = useRef<typeof subscribe | null>(null);
    const callSite = options?.callSite;

    if (prevSubscribeRef.current !== null && !Object.is(prevSubscribeRef.current, subscribe)) {
      collector.record({
        type: 'unstable_subscribe',
        ...(callSite ? { callSite } : {}),
        message: `Unstable subscribe() reference passed to useSyncExternalStore${callSite ? ` at ${callSite}` : ''}; React will resubscribe on every render.`,
      });
    }
    prevSubscribeRef.current = subscribe;

    const probedGetSnapshot = (): Snapshot =>
      probeSnapshotStability(getSnapshot, collector, callSite);

    return rawUseSyncExternalStore(
      subscribe,
      probedGetSnapshot,
      getServerSnapshot ?? getSnapshot,
    );
  };
}

/**
 * Default instrumented `useSyncExternalStore` target imported by `@synclane/guard/vite`.
 */
export const useGuardedSyncExternalStore = createGuardedSyncExternalStore();
