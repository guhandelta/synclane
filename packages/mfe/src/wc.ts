import { getSyncLaneBus } from '@synclane/core';
import type {
  Epoch,
  LanePriority,
  MVCCStore,
  SyncLaneBus,
  Unsubscribe,
} from '@synclane/core';
import { createStableSnapshot } from '@synclane/core/snapshot';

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

export interface BindElementOptions<TState, TSelected = TState> {
  /** Direct MVCC store instance, or omit and provide `storeId` for out-of-order MFE discovery. */
  store?: MVCCStore<TState>;
  /** Store ID on the SyncLane bus (resolved asynchronously via `onStoreAvailable`). */
  storeId?: string;
  /** Optional custom bus (defaults to `getSyncLaneBus()`). */
  bus?: SyncLaneBus;
  /** Optional selector projected through `createStableSnapshot` to prevent redundant DOM work. */
  selector?: (state: TState) => TSelected;
  /** Optional versioned Schema Lens name to read instead of raw state. */
  lensVersion?: string;
  /** Scheduling lane for DOM updates. Defaults to `'transition'`. */
  lane?: LanePriority;
  /** Optional custom equality check on the selected value. Defaults to `Object.is`. */
  equals?: (prev: TSelected, next: TSelected) => boolean;
  /** Render callback invoked with the projected snapshot and its MVCC epoch. */
  onRender: (value: TSelected, epoch: Epoch, element: Element) => void;
}

export interface ElementStoreController<TSelected> {
  /** Disconnects store & bus subscriptions and cancels any pending scheduled render. */
  readonly dispose: Unsubscribe;
  /** Returns the last rendered snapshot value, or `undefined` if the store has not mounted yet. */
  readonly getSnapshot: () => TSelected | undefined;
  /** Returns true once the target store has attached and is actively synchronized. */
  readonly isConnected: () => boolean;
}

/**
 * Binds any DOM Element, Shadow DOM host, or Web Component to an `@synclane/core` MVCC
 * store with out-of-order MFE discovery (`onStoreAvailable`), `createStableSnapshot`
 * memoization, and `scheduler.postTask` coalescing for non-blocking `'transition'` / `'idle'`
 * DOM updates.
 */
export function bindElementToStore<TState, TSelected = TState>(
  element: Element,
  options: BindElementOptions<TState, TSelected>,
): ElementStoreController<TSelected> {
  const {
    store: directStore,
    storeId,
    bus = getSyncLaneBus(),
    selector,
    lensVersion,
    lane = 'transition',
    equals = Object.is,
    onRender,
  } = options;

  if (!directStore && !storeId) {
    throw new Error('[@synclane/mfe/wc] Either `store` or `storeId` must be provided.');
  }

  let disposed = false;
  let connected = false;
  let hasRendered = false;
  let lastValue: TSelected | undefined;
  let unsubBus: Unsubscribe | null = null;
  let unsubStore: Unsubscribe | null = null;
  let pendingAbort: AbortController | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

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

  const scheduleRender = (task: () => void): void => {
    cancelScheduled();
    if (disposed) return;

    if (lane === 'urgent') {
      task();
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
            task();
          },
          { priority, signal: controller.signal },
        )
        .catch(() => {
          // Aborted tasks are expected when rapid commits coalesce.
        });
      return;
    }

    // Fallback when Prioritized Task Scheduling API is unavailable
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      if (!disposed) task();
    }, 0);
  };

  const attachStore = (store: MVCCStore<TState>): void => {
    if (disposed) return;
    connected = true;

    const readValue: () => TSelected = lensVersion
      ? () => store.readLens<TSelected>(lensVersion)
      : selector
        ? createStableSnapshot(() => store.getState(), selector, { equals })
        : () => store.getState() as unknown as TSelected;

    const flush = (force: boolean): void => {
      if (disposed) return;
      const head = store.getHead();
      const nextValue = readValue();
      if (!force && hasRendered && equals(lastValue as TSelected, nextValue)) {
        return;
      }
      hasRendered = true;
      lastValue = nextValue;
      onRender(nextValue, head.epoch, element);
    };

    // Initial synchronous hydration paint on connect
    flush(true);

    unsubStore = store.subscribe(() => {
      scheduleRender(() => flush(false));
    });
  };

  if (directStore) {
    attachStore(directStore);
  } else if (storeId) {
    unsubBus = bus.onStoreAvailable<TState>(storeId, attachStore);
  }

  const dispose: Unsubscribe = () => {
    if (disposed) return;
    disposed = true;
    connected = false;
    cancelScheduled();
    unsubStore?.();
    unsubBus?.();
    unsubStore = null;
    unsubBus = null;
  };

  return {
    dispose,
    getSnapshot: () => lastValue,
    isConnected: () => connected,
  };
}
