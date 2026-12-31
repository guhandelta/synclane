import type { Epoch, LanePriority, MVCCStore } from '@synclane/core';
import { createStableSnapshot, shallowEqual } from '@synclane/core/snapshot';
import {
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { BoundaryContext } from './context.js';

export interface SyncLaneHookOptions<TSelected> {
  /**
   * Optional custom equality function for derived selector results.
   * Defaults to `shallowEqual` when a `selector` is provided, or `Object.is` otherwise.
   */
  equals?: (prev: TSelected, next: TSelected) => boolean;
}

const identity = <T,>(value: T): T => value;
const noopSubscribe = () => () => {};

/**
 * Urgent / `HEAD` lane hook backed by `useSyncExternalStore`.
 *
 * - Automatically stabilizes `subscribe` so inline usage never thrashes subscriptions.
 * - Wraps derived selectors in `createStableSnapshot` + `shallowEqual` so inline selectors
 *   (including prop-dependent closures) stay fresh on prop changes while never triggering
 *   React's `getSnapshot` caching errors.
 * - Automatically wires `getServerSnapshot` for SSR hydration.
 */
export function useHead<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  selector?: (state: TState) => TSelected,
  options?: SyncLaneHookOptions<TSelected>,
): TSelected {
  const effectiveSelector = selector ?? (identity as (state: TState) => TSelected);
  const selectorRef = useRef(effectiveSelector);
  const selectorChanged = selectorRef.current !== effectiveSelector;
  selectorRef.current = effectiveSelector;

  const equalsRef = useRef(options?.equals);
  equalsRef.current = options?.equals;

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(() => onStoreChange()),
    [store],
  );

  const hasSelector = Boolean(selector);

  const stableReader = useMemo(() => {
    if (!hasSelector) {
      return null;
    }
    return createStableSnapshot(
      () => store.getState(),
      (state) => selectorRef.current(state),
      {
        equals: (prev, next) =>
          equalsRef.current ? equalsRef.current(prev, next) : shallowEqual(prev, next),
      },
    );
  }, [store, hasSelector]);

  if (stableReader && selectorChanged) {
    stableReader.invalidate();
  }

  const getSnapshot = useCallback(
    () => (stableReader ? stableReader() : (store.getState() as unknown as TSelected)),
    [stableReader, store],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Concurrent / Transition-safe lane hook.
 *
 * - Inside a `<SyncLaneBoundary store={store}>`, reads from the boundary's coordinated
 *   `pinnedEpoch` during transitions so sibling components never tear and mid-transition
 *   external mutations never force a blocking sync fallback.
 * - Schedules incoming store commits inside React's `startTransition` so mutations do
 *   not bypass transitions or replace existing UI with `<Suspense>` fallbacks.
 */
export function useConcurrent<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  selector?: (state: TState) => TSelected,
  options?: SyncLaneHookOptions<TSelected>,
): TSelected {
  const boundary = useContext(BoundaryContext);
  const pinnedEpoch =
    boundary && boundary.storeId === store.id ? boundary.pinnedEpoch : null;

  const [localEpoch, setLocalEpoch] = useState<Epoch>(() => store.getHead().epoch);

  useEffect(() => {
    setLocalEpoch(store.getHead().epoch);
    return store.subscribe((record) => {
      startTransition(() => {
        setLocalEpoch(record.epoch);
      });
    });
  }, [store]);

  const activeEpoch = pinnedEpoch !== null ? pinnedEpoch : localEpoch;
  const activeEpochRef = useRef(activeEpoch);
  activeEpochRef.current = activeEpoch;

  const effectiveSelector = selector ?? (identity as (state: TState) => TSelected);
  const selectorRef = useRef(effectiveSelector);
  const selectorChanged = selectorRef.current !== effectiveSelector;
  selectorRef.current = effectiveSelector;

  const equalsRef = useRef(options?.equals);
  equalsRef.current = options?.equals;

  const hasSelector = Boolean(selector);

  const stableReader = useMemo(() => {
    if (!hasSelector) {
      return null;
    }
    return createStableSnapshot(
      () => store.getSnapshotAt(activeEpochRef.current).state,
      (state) => selectorRef.current(state),
      {
        equals: (prev, next) =>
          equalsRef.current ? equalsRef.current(prev, next) : shallowEqual(prev, next),
      },
    );
  }, [store, hasSelector]);

  if (stableReader && selectorChanged) {
    stableReader.invalidate();
  }

  return stableReader
    ? stableReader()
    : (store.getSnapshotAt(activeEpoch).state as unknown as TSelected);
}

export interface UseLensOptions {
  /** Lane to read the versioned Schema Lens on. Defaults to `'transition'`. */
  lane?: Exclude<LanePriority, 'idle'>;
}

/**
 * Reads a WeakMap-memoized versioned `SchemaLens` from an MVCC store on either
 * the `'transition'` (non-blocking) or `'urgent'` (`useSyncExternalStore`) lane.
 */
export function useLens<TState, TView>(
  store: MVCCStore<TState>,
  version: string,
  options?: UseLensOptions,
): TView {
  const lane = options?.lane ?? 'transition';
  const isUrgent = lane === 'urgent';
  const boundary = useContext(BoundaryContext);
  const pinnedEpoch =
    boundary && boundary.storeId === store.id ? boundary.pinnedEpoch : null;

  const [localEpoch, setLocalEpoch] = useState<Epoch>(() => store.getHead().epoch);

  useEffect(() => {
    if (isUrgent) return;
    setLocalEpoch(store.getHead().epoch);
    return store.subscribe((record) => {
      startTransition(() => {
        setLocalEpoch(record.epoch);
      });
    });
  }, [store, isUrgent]);

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      isUrgent ? store.subscribe(() => onStoreChange()) : noopSubscribe(),
    [store, isUrgent],
  );

  const getUrgentLens = useCallback(
    () => store.readLens<TView>(version),
    [store, version],
  );

  const urgentView = useSyncExternalStore(subscribe, getUrgentLens, getUrgentLens);

  if (isUrgent) {
    return urgentView;
  }

  const activeEpoch = pinnedEpoch !== null ? pinnedEpoch : localEpoch;
  return store.readLens<TView>(version, activeEpoch);
}
