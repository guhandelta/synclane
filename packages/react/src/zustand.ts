import { createMVCCStore } from '@synclane/core';
import type { MVCCStore, MVCCStoreOptions, Unsubscribe } from '@synclane/core';

/**
 * Structural subset of a Zustand vanilla store (`createStore` or `useBoundStore`).
 * Avoids requiring `zustand` as a hard runtime dependency of `@synclane/react`.
 */
export interface ZustandStoreLike<T> {
  getState: () => T;
  setState: (
    partial: T | Partial<T> | ((state: T) => T | Partial<T>),
    replace?: boolean,
  ) => void;
  subscribe: (listener: (state: T, prevState: T) => void) => () => void;
}

export interface WrapZustandOptions<T>
  extends Omit<MVCCStoreOptions<T>, 'initialState'> {
  /**
   * `sourceMfe` tag attributed to direct `zustandStore.setState()` calls that bypass
   * SyncLane's `commit()`. Defaults to `'zustand-external'`.
   */
  externalSourceMfe?: string;
}

export interface WrappedZustandStore<T> {
  /** MVCC store mirroring the wrapped Zustand store bidirectionally. */
  readonly store: MVCCStore<T>;
  /** Detaches bidirectional synchronization subscriptions cleanly. */
  readonly dispose: Unsubscribe;
}

/**
 * Wraps an existing Zustand store in a bidirectional MVCC ring buffer so concurrent
 * React consumers (`useConcurrent` / `<SyncLaneBoundary>`) can read pinned epochs
 * without sync fallbacks—even when legacy MFEs mutate the Zustand store directly.
 */
export function wrapZustand<T>(
  zustandStore: ZustandStoreLike<T>,
  options: WrapZustandOptions<T>,
): WrappedZustandStore<T> {
  const { externalSourceMfe = 'zustand-external', ...mvccOptions } = options;

  const store = createMVCCStore<T>({
    ...mvccOptions,
    initialState: zustandStore.getState(),
  });

  let isInternalSync = false;

  // 1. Direct external Zustand writes -> mint a new MVCC epoch
  const unsubZustand = zustandStore.subscribe((nextState) => {
    if (isInternalSync) return;
    isInternalSync = true;
    try {
      store.commit(() => nextState, {
        sourceMfe: externalSourceMfe,
        lane: 'urgent',
        reason: 'zustand:setState',
      });
    } finally {
      isInternalSync = false;
    }
  });

  // 2. SyncLane commits -> mirror back to the underlying Zustand store
  const unsubMvcc = store.subscribe((record) => {
    if (isInternalSync) return;
    isInternalSync = true;
    try {
      zustandStore.setState(record.state, true);
    } finally {
      isInternalSync = false;
    }
  });

  const dispose: Unsubscribe = () => {
    unsubZustand();
    unsubMvcc();
  };

  return { store, dispose };
}
