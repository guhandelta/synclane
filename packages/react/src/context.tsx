import { getSyncLaneBus } from '@synclane/core';
import type { Epoch, MVCCStore, SyncLaneBus, Unsubscribe } from '@synclane/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import type { ReactNode } from 'react';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const BusContext = createContext<SyncLaneBus | null>(null);

export interface SyncLaneBoundaryContextValue {
  readonly storeId: string;
  readonly pinnedEpoch: Epoch | null;
  readonly isPending: boolean;
  readonly runTransition: (updater?: () => void) => void;
}

export const BoundaryContext = createContext<SyncLaneBoundaryContextValue | null>(null);

export interface SyncLaneProviderProps {
  /** Optional custom or request-scoped SSR bus instance. */
  bus?: SyncLaneBus;
  children: ReactNode;
}

/**
 * Provides a scoped `SyncLaneBus` to the React tree (recommended for SSR per-request
 * isolation or isolated test suites). Falls back to `getSyncLaneBus()` when omitted.
 */
export function SyncLaneProvider({ bus, children }: SyncLaneProviderProps) {
  const resolvedBus = useMemo(() => bus ?? getSyncLaneBus(), [bus]);
  return <BusContext.Provider value={resolvedBus}>{children}</BusContext.Provider>;
}

/**
 * Returns the nearest `SyncLaneBus` from `<SyncLaneProvider>`, or falls back to
 * the environment default (`getSyncLaneBus()`).
 */
export function useSyncLaneBus(): SyncLaneBus {
  const ctxBus = useContext(BusContext);
  return ctxBus ?? getSyncLaneBus();
}

export interface SyncLaneBoundaryProps<T> {
  /** The MVCC store whose epoch will be pinned across concurrent transitions in this subtree. */
  store: MVCCStore<T>;
  children: ReactNode;
}

/**
 * Coordinates intra-tree MVCC epoch pinning for all descendant `useConcurrent(store)`
 * consumers. Starting a transition via `useSyncTransition()` pins the current `HEAD`
 * epoch so every component in the subtree reads the exact same snapshot during the
 * transition—preventing both intra-tree tearing and blocking sync fallbacks—and
 * automatically unpins & reconciles to `HEAD` after commit.
 */
export function SyncLaneBoundary<T>({ store, children }: SyncLaneBoundaryProps<T>) {
  const [pinnedEpoch, setPinnedEpoch] = useState<Epoch | null>(null);
  const [isPending, startTransition] = useTransition();
  const activeUnpinRef = useRef<Unsubscribe | null>(null);

  const releaseActivePin = useCallback(() => {
    if (activeUnpinRef.current) {
      const release = activeUnpinRef.current;
      activeUnpinRef.current = null;
      release();
    }
  }, []);

  const runTransition = useCallback(
    (updater?: () => void) => {
      releaseActivePin();
      const targetEpoch = store.getHead().epoch;
      activeUnpinRef.current = store.pinEpoch(targetEpoch);

      startTransition(() => {
        updater?.();
        setPinnedEpoch(targetEpoch);
      });
    },
    [store, releaseActivePin],
  );

  // Release the epoch pin once the transition commits and reconcile smoothly to HEAD.
  useIsomorphicLayoutEffect(() => {
    if (pinnedEpoch === null) return;
    releaseActivePin();
    startTransition(() => {
      setPinnedEpoch(null);
    });
  }, [pinnedEpoch, releaseActivePin]);

  // Ensure no lease leaks if the boundary unmounts mid-transition.
  useEffect(() => releaseActivePin, [releaseActivePin]);

  const value = useMemo<SyncLaneBoundaryContextValue>(
    () => ({
      storeId: store.id,
      pinnedEpoch,
      isPending,
      runTransition,
    }),
    [store.id, pinnedEpoch, isPending, runTransition],
  );

  return <BoundaryContext.Provider value={value}>{children}</BoundaryContext.Provider>;
}

/**
 * Returns `[isPending, runTransition]` bound to the nearest `<SyncLaneBoundary>`.
 * Outside a boundary, falls back gracefully to React's built-in `useTransition()`.
 */
export function useSyncTransition(): readonly [boolean, (updater?: () => void) => void] {
  const boundary = useContext(BoundaryContext);
  const [fallbackPending, fallbackStartTransition] = useTransition();

  const fallbackRun = useCallback(
    (updater?: () => void) => {
      fallbackStartTransition(() => {
        updater?.();
      });
    },
    [],
  );

  if (boundary) {
    return [boundary.isPending, boundary.runTransition] as const;
  }

  return [fallbackPending, fallbackRun] as const;
}
