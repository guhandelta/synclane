import { getSyncLaneBus } from './bus.js';
import type {
  CommitMeta,
  CommitMetaInput,
  Epoch,
  MVCCStore,
  MVCCStoreOptions,
  SchemaLens,
  SnapshotRecord,
  StoreListener,
  Unsubscribe,
} from './types.js';

const DEFAULT_MAX_HISTORY = 32;
const DEFAULT_MAX_PIN_MS = 15_000;

interface RegisteredLens<TState, TView> {
  readonly lens: SchemaLens<TState, TView>;
  readonly objectCache: WeakMap<object, TView>;
  hasPrimitiveCache: boolean;
  lastPrimitiveInput: TState | undefined;
  lastPrimitiveOutput: TView | undefined;
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

/**
 * Creates a Multi-Version Concurrency Control (MVCC) external store backed by a
 * bounded FIFO snapshot ring buffer, reference-counted epoch lease pinning,
 * TTL vacuuming, and WeakMap-memoized versioned Schema Lenses.
 */
export function createMVCCStore<T>(options: MVCCStoreOptions<T>): MVCCStore<T> {
  const {
    id,
    initialState,
    maxHistory = DEFAULT_MAX_HISTORY,
    maxPinMs = DEFAULT_MAX_PIN_MS,
    defaultSourceMfe = 'unknown',
    autoRegister = true,
    registrationMode = 'reuse',
    equals = Object.is,
    now = Date.now,
  } = options;

  if (maxHistory < 1) {
    throw new RangeError(`[@synclane/core] maxHistory must be >= 1, received ${maxHistory}`);
  }
  if (maxPinMs < 0) {
    throw new RangeError(`[@synclane/core] maxPinMs must be >= 0, received ${maxPinMs}`);
  }

  const bus = options.bus ?? getSyncLaneBus();

  // If reusing an already-registered store on the same bus (common across MFE bundles),
  // return the existing live instance immediately.
  if (autoRegister && registrationMode === 'reuse') {
    const existing = bus.get<T>(id);
    if (existing) {
      return bus.register(existing, 'reuse');
    }
  }

  let headEpoch: Epoch = 0;
  let headRecord: SnapshotRecord<T> = {
    epoch: 0,
    state: initialState,
    meta: {
      sourceMfe: defaultSourceMfe,
      lane: 'urgent',
      timestamp: now(),
      reason: 'init',
    },
  };

  const ringBuffer = new Map<Epoch, SnapshotRecord<T>>([[0, headRecord]]);
  const leases = new Map<Epoch, Map<symbol, number>>();
  const listeners = new Set<StoreListener<T>>();
  const lenses = new Map<string, RegisteredLens<T, unknown>>();

  const vacuum = (): void => {
    const currentTime = now();

    // 1. Expire any leaked leases older than maxPinMs
    for (const [epoch, epochLeases] of leases) {
      for (const [token, leasedAt] of epochLeases) {
        const leaseAgeMs = currentTime - leasedAt;
        if (leaseAgeMs > maxPinMs) {
          epochLeases.delete(token);
          bus.emitTelemetry({
            type: 'pin_expired',
            storeId: id,
            epoch,
            leaseAgeMs,
            timestamp: currentTime,
          });
        }
      }
      if (epochLeases.size === 0) {
        leases.delete(epoch);
      }
    }

    // 2. Evict oldest unpinned snapshots whenever unpinned history exceeds maxHistory
    let unpinnedCount = 0;
    for (const epoch of ringBuffer.keys()) {
      if (!leases.has(epoch)) {
        unpinnedCount++;
      }
    }

    if (unpinnedCount <= maxHistory) return;

    for (const epoch of ringBuffer.keys()) {
      if (unpinnedCount <= maxHistory) break;
      if (epoch === headEpoch) continue;
      if (leases.has(epoch)) continue;

      ringBuffer.delete(epoch);
      unpinnedCount--;
    }
  };

  const getHead = (): SnapshotRecord<T> => headRecord;

  const getState = (): T => headRecord.state;

  const hasEpoch = (epoch: Epoch): boolean => ringBuffer.has(epoch);

  const getSnapshotAt = (epoch: Epoch): SnapshotRecord<T> => {
    const found = ringBuffer.get(epoch);
    if (found) return found;

    bus.emitTelemetry({
      type: 'epoch_evicted_read',
      storeId: id,
      requestedEpoch: epoch,
      fallbackEpoch: headEpoch,
      timestamp: now(),
    });

    return headRecord;
  };

  const commit = (
    updater: T | ((prev: T) => T),
    metaInput?: CommitMetaInput,
  ): SnapshotRecord<T> => {
    const nextState =
      typeof updater === 'function'
        ? (updater as (prev: T) => T)(headRecord.state)
        : updater;

    if (equals(headRecord.state, nextState)) {
      return headRecord;
    }

    const prevEpoch = headEpoch;
    const nextEpoch = prevEpoch + 1;
    const meta: CommitMeta = {
      sourceMfe: metaInput?.sourceMfe ?? defaultSourceMfe,
      lane: metaInput?.lane ?? 'urgent',
      timestamp: now(),
      ...(metaInput?.reason !== undefined ? { reason: metaInput.reason } : {}),
    };

    const nextRecord: SnapshotRecord<T> = {
      epoch: nextEpoch,
      state: nextState,
      meta,
    };

    headEpoch = nextEpoch;
    headRecord = nextRecord;
    ringBuffer.set(nextEpoch, nextRecord);

    vacuum();

    bus.emitTelemetry({
      type: 'commit',
      storeId: id,
      epoch: nextEpoch,
      prevEpoch,
      meta,
    });

    for (const listener of listeners) {
      listener(nextRecord);
    }

    return nextRecord;
  };

  const pinEpoch = (epoch: Epoch): Unsubscribe => {
    if (!ringBuffer.has(epoch)) {
      // Cannot pin an already-evicted epoch; return no-op disposer.
      return () => {};
    }

    const token = Symbol('synclane-lease');
    let epochLeases = leases.get(epoch);
    if (!epochLeases) {
      epochLeases = new Map<symbol, number>();
      leases.set(epoch, epochLeases);
    }
    epochLeases.set(token, now());

    let released = false;
    return () => {
      if (released) return;
      released = true;

      const active = leases.get(epoch);
      if (active) {
        active.delete(token);
        if (active.size === 0) {
          leases.delete(epoch);
        }
      }
      vacuum();
    };
  };

  const getPinCount = (epoch?: Epoch): number => {
    if (epoch !== undefined) {
      return leases.get(epoch)?.size ?? 0;
    }
    let total = 0;
    for (const epochLeases of leases.values()) {
      total += epochLeases.size;
    }
    return total;
  };

  const subscribe = (listener: StoreListener<T>): Unsubscribe => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const registerLens = <TView>(lens: SchemaLens<T, TView>): void => {
    lenses.set(lens.version, {
      lens: lens as SchemaLens<T, unknown>,
      objectCache: new WeakMap<object, unknown>(),
      hasPrimitiveCache: false,
      lastPrimitiveInput: undefined,
      lastPrimitiveOutput: undefined,
    });
  };

  const readLens = <TView>(version: string, epoch?: Epoch): TView => {
    const entry = lenses.get(version);
    if (!entry) {
      throw new Error(
        `[@synclane/core] Schema lens "${version}" is not registered on store "${id}".`,
      );
    }

    const record = epoch === undefined ? headRecord : getSnapshotAt(epoch);
    const state = record.state;

    if (isObjectLike(state)) {
      if (entry.objectCache.has(state)) {
        return entry.objectCache.get(state) as TView;
      }
      const projected = entry.lens.project(state);
      entry.objectCache.set(state, projected);
      return projected as TView;
    }

    if (entry.hasPrimitiveCache && Object.is(entry.lastPrimitiveInput, state)) {
      return entry.lastPrimitiveOutput as TView;
    }

    const projected = entry.lens.project(state);
    entry.hasPrimitiveCache = true;
    entry.lastPrimitiveInput = state;
    entry.lastPrimitiveOutput = projected;
    return projected as TView;
  };

  const getHistory = (): readonly SnapshotRecord<T>[] => {
    return Array.from(ringBuffer.values());
  };

  const store: MVCCStore<T> = {
    id,
    getHead,
    getState,
    getSnapshotAt,
    hasEpoch,
    commit,
    pinEpoch,
    getPinCount,
    subscribe,
    registerLens,
    readLens,
    getHistory,
  };

  if (autoRegister) {
    return bus.register(store, registrationMode);
  }

  return store;
}
