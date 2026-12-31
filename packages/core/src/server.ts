import { AsyncLocalStorage } from 'node:async_hooks';
import { _setServerBusResolver, createSyncLaneBus } from './bus.js';
import type { SyncLaneBus } from './types.js';

const serverBusStorage = new AsyncLocalStorage<SyncLaneBus>();

// Connect the core bus resolver to AsyncLocalStorage for automatic SSR request isolation.
_setServerBusResolver(() => serverBusStorage.getStore());

/**
 * Creates a fresh request-scoped `SyncLaneBus` for SSR environments.
 */
export function createServerBus(): SyncLaneBus {
  return createSyncLaneBus();
}

/**
 * Returns the active request-scoped `SyncLaneBus` if called inside `runWithServerBus()`,
 * or `undefined` otherwise.
 */
export function getServerBus(): SyncLaneBus | undefined {
  return serverBusStorage.getStore();
}

/**
 * Executes `fn` with an isolated `SyncLaneBus` bound to the current async execution context
 * via `AsyncLocalStorage`, preventing cross-request state leakage during SSR.
 */
export function runWithServerBus<T>(
  fn: (bus: SyncLaneBus) => T,
  bus: SyncLaneBus = createSyncLaneBus(),
): T {
  return serverBusStorage.run(bus, () => fn(bus));
}
