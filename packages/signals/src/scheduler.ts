import type { Epoch, LanePriority, MVCCStore, Unsubscribe } from '@synclane/core';
import { createStableSnapshot, shallowEqual } from '@synclane/core/snapshot';

interface PrioritizedScheduler {
  postTask<T>(
    callback: () => T,
    options?: { priority?: 'user-blocking' | 'user-visible' | 'background'; signal?: AbortSignal },
  ): Promise<T>;
}

function getPrioritizedScheduler(): PrioritizedScheduler | undefined {
  const candidate = (globalThis as { scheduler?: PrioritizedScheduler }).scheduler;
  return candidate && typeof candidate.postTask === 'function' ? candidate : undefined;
}

export interface SignalBridgeOptions<TState, TSelected = TState> {
  /** Optional selector wrapped in `createStableSnapshot` + `shallowEqual`. */
  selector?: (state: TState) => TSelected;
  /** Optional versioned Schema Lens name to read instead of raw state. */
  lensVersion?: string;
  /** Scheduling lane for propagating commits into the signal. Defaults to `'transition'`. */
  lane?: LanePriority;
  /** Custom equality comparator. Defaults to `shallowEqual` when `selector` is set, else `Object.is`. */
  equals?: (prev: TSelected, next: TSelected) => boolean;
  /**
   * Optional framework-native transition scheduler (e.g. SolidJS `startTransition`).
   * Used when `lane === 'transition'`.
   */
  scheduleTransition?: (fn: () => void) => void;
}

export interface EpochSignalBridge<TSelected> {
  /** Reads the current projected value (from the pinned epoch if pinned, otherwise `HEAD`). */
  read(): TSelected;
  /** Pins the bridge to the current `HEAD` epoch (holding a lease on the MVCC store) and returns `unpin()`. */
  pin(): Unsubscribe;
  /** Subscribes a signal setter to lane-scheduled updates. Returns an unsubscribe handle. */
  subscribe(onValue: (next: TSelected, epoch: Epoch) => void): Unsubscribe;
  /** Releases any active pin, cancels scheduled work, and detaches from the store. */
  dispose: Unsubscribe;
}

/**
 * Shared transition-aware MVCC signal bridge powering all `@synclane/signals/*` adapters.
 * Provides leaf-tracked memoization, `scheduler.postTask` coalescing, and cross-MFE epoch pinning.
 */
export function createEpochSignalBridge<TState, TSelected = TState>(
  store: MVCCStore<TState>,
  options?: SignalBridgeOptions<TState, TSelected>,
): EpochSignalBridge<TSelected> {
  const selector = options?.selector;
  const lensVersion = options?.lensVersion;
  const lane = options?.lane ?? 'transition';
  const equals = options?.equals ?? (selector ? shallowEqual : Object.is);
  const scheduleTransition = options?.scheduleTransition;

  let disposed = false;
  let pinnedEpoch: Epoch | null = null;
  let releasePin: Unsubscribe | null = null;
  let pendingAbort: AbortController | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const listeners = new Set<(next: TSelected, epoch: Epoch) => void>();

  const currentEpoch = (): Epoch =>
    pinnedEpoch !== null ? pinnedEpoch : store.getHead().epoch;

  const stableReader = lensVersion
    ? () => store.readLens<TSelected>(lensVersion, currentEpoch())
    : selector
      ? createStableSnapshot(
          () => store.getSnapshotAt(currentEpoch()).state,
          selector,
          { equals },
        )
      : () => store.getSnapshotAt(currentEpoch()).state as unknown as TSelected;

  let lastEmitted: TSelected = stableReader();

  const cancelScheduled = (): void => {
    if (pendingAbort) {
      pendingAbort.abort();
      pendingAbort = null;
    }
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const emitIfChanged = (): void => {
    if (disposed || pinnedEpoch !== null) return;
    const epoch = currentEpoch();
    const next = stableReader();
    if (equals(lastEmitted, next)) return;
    lastEmitted = next;
    for (const listener of listeners) {
      listener(next, epoch);
    }
  };

  const scheduleEmit = (): void => {
    if (disposed || pinnedEpoch !== null) return;
    cancelScheduled();

    if (lane === 'urgent') {
      emitIfChanged();
      return;
    }

    if (lane === 'transition' && scheduleTransition) {
      scheduleTransition(() => {
        if (!disposed) emitIfChanged();
      });
      return;
    }

    const scheduler = getPrioritizedScheduler();
    const priority = lane === 'idle' ? 'background' : 'user-visible';

    if (scheduler) {
      const controller = new AbortController();
      pendingAbort = controller;
      void scheduler
        .postTask(
          () => {
            if (disposed || controller.signal.aborted) return;
            pendingAbort = null;
            emitIfChanged();
          },
          { priority, signal: controller.signal },
        )
        .catch(() => {
          // Expected when rapid commits coalesce
        });
      return;
    }

    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      if (!disposed) emitIfChanged();
    }, 0);
  };

  const unsubStore = store.subscribe(() => {
    scheduleEmit();
  });

  const pin = (): Unsubscribe => {
    if (disposed) return () => {};
    if (releasePin) {
      releasePin();
      releasePin = null;
    }
    const target = store.getHead().epoch;
    pinnedEpoch = target;
    releasePin = store.pinEpoch(target);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      pinnedEpoch = null;
      if (releasePin) {
        const fn = releasePin;
        releasePin = null;
        fn();
      }
      scheduleEmit();
    };
  };

  const subscribe = (onValue: (next: TSelected, epoch: Epoch) => void): Unsubscribe => {
    listeners.add(onValue);
    return () => {
      listeners.delete(onValue);
    };
  };

  const dispose: Unsubscribe = () => {
    if (disposed) return;
    disposed = true;
    cancelScheduled();
    if (releasePin) {
      releasePin();
      releasePin = null;
    }
    pinnedEpoch = null;
    unsubStore();
    listeners.clear();
  };

  return {
    read: () => stableReader(),
    pin,
    subscribe,
    dispose,
  };
}
