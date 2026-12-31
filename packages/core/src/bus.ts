import type {
  MVCCStore,
  StoreRegistrationMode,
  SyncLaneBus,
  TelemetryEvent,
  TelemetryListener,
  Unsubscribe,
} from './types.js';

export const SYNC_LANE_BUS_VERSION = '1.0.0';
export const SYNC_LANE_BUS_SYMBOL = Symbol.for('@synclane/bus:v1');

type ServerBusResolver = () => SyncLaneBus | undefined;
let serverBusResolver: ServerBusResolver | null = null;

/**
 * Internal hook used by `@synclane/core/server` to connect `AsyncLocalStorage`
 * request-scoped buses without importing `node:async_hooks` into browser bundles.
 * @internal
 */
export function _setServerBusResolver(resolver: ServerBusResolver | null): void {
  serverBusResolver = resolver;
}

/**
 * Creates a standalone, isolated `SyncLaneBus` instance.
 * Ideal for SSR per-request isolation, tests, or scoped sandboxes.
 */
export function createSyncLaneBus(): SyncLaneBus {
  const stores = new Map<string, MVCCStore<unknown>>();
  const waiters = new Map<string, Set<(store: MVCCStore<unknown>) => void>>();
  const telemetryListeners = new Set<TelemetryListener>();

  const emitTelemetry = (event: TelemetryEvent): void => {
    for (const listener of telemetryListeners) {
      try {
        listener(event);
      } catch {
        // Telemetry observers must never break state mutations.
      }
    }
  };

  const register = <T>(
    store: MVCCStore<T>,
    mode: StoreRegistrationMode = 'reuse',
  ): MVCCStore<T> => {
    const existing = stores.get(store.id);
    if (existing && mode === 'reuse') {
      emitTelemetry({
        type: 'store_registered',
        storeId: store.id,
        mode,
        replaced: false,
        timestamp: Date.now(),
      });
      return existing as MVCCStore<T>;
    }

    const replaced = existing !== undefined;
    stores.set(store.id, store as MVCCStore<unknown>);

    emitTelemetry({
      type: 'store_registered',
      storeId: store.id,
      mode,
      replaced,
      timestamp: Date.now(),
    });

    const pending = waiters.get(store.id);
    if (pending && pending.size > 0) {
      waiters.delete(store.id);
      for (const callback of pending) {
        callback(store as MVCCStore<unknown>);
      }
    }

    return store;
  };

  const get = <T = unknown>(storeId: string): MVCCStore<T> | undefined => {
    return stores.get(storeId) as MVCCStore<T> | undefined;
  };

  const listStores = (): readonly string[] => {
    return Array.from(stores.keys());
  };

  const onStoreAvailable = <T = unknown>(
    storeId: string,
    callback: (store: MVCCStore<T>) => void,
  ): Unsubscribe => {
    const existing = stores.get(storeId);
    if (existing) {
      callback(existing as MVCCStore<T>);
      return () => {};
    }

    let listeners = waiters.get(storeId);
    if (!listeners) {
      listeners = new Set();
      waiters.set(storeId, listeners);
    }

    const wrapped = callback as (store: MVCCStore<unknown>) => void;
    listeners.add(wrapped);

    return () => {
      const current = waiters.get(storeId);
      if (!current) return;
      current.delete(wrapped);
      if (current.size === 0) {
        waiters.delete(storeId);
      }
    };
  };

  const attachTelemetry = (listener: TelemetryListener): Unsubscribe => {
    telemetryListeners.add(listener);
    return () => {
      telemetryListeners.delete(listener);
    };
  };

  return {
    version: SYNC_LANE_BUS_VERSION,
    register,
    get,
    listStores,
    onStoreAvailable,
    attachTelemetry,
    emitTelemetry,
  };
}

/**
 * Resolves the active `SyncLaneBus`:
 * - In browsers (`typeof window !== 'undefined'`), anchors a shared singleton on
 *   `globalThis[Symbol.for('@synclane/bus:v1')]` so polyglot MFEs and mismatched minor
 *   versions share the same store registry without bundler singleton configuration.
 * - On SSR servers (`typeof window === 'undefined'`), resolves the request-scoped
 *   `AsyncLocalStorage` bus when wrapped in `runWithServerBus()`, or returns an isolated
 *   ephemeral bus to prevent cross-request state leakage.
 */
export function getSyncLaneBus(): SyncLaneBus {
  if (typeof window === 'undefined') {
    const scopedBus = serverBusResolver?.();
    if (scopedBus) return scopedBus;
    return createSyncLaneBus();
  }

  const globalRecord = globalThis as Record<symbol, SyncLaneBus | undefined>;
  let bus = globalRecord[SYNC_LANE_BUS_SYMBOL];
  if (!bus) {
    bus = createSyncLaneBus();
    globalRecord[SYNC_LANE_BUS_SYMBOL] = bus;
  }
  return bus;
}
