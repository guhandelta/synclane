# @synclane/signals

## 0.3.0

### Minor Changes

- 8763ea8: Initial public release of the `@synclane/*` MVCC external store and polyglot microfrontend state suite:

  - **`@synclane/core`**: Zero-dependency MVCC ring-buffer store with reference-counted epoch pinning, `maxPinMs` TTL vacuuming, WeakMap-memoized `SchemaLens` projections, global `Symbol.for` bus + `AsyncLocalStorage` SSR isolation (`@synclane/core/server`), and Proxy-tracked `createStableSnapshot` (`@synclane/core/snapshot`).
  - **`@synclane/react`**: React 18/19 concurrent lane hooks (`useHead`, `useConcurrent`, `useLens`, `useSyncTransition`), `<SyncLaneBoundary>` coordinated epoch pinning, and `wrapZustand` / `wrapRedux` drop-in adapters.
  - **`@synclane/mfe`**: Framework-less Web Components controller (`./wc`), `BroadcastChannel`/`MessagePort` epoch transport (`./transport`), and typed monorepo slice ownership contracts (`./contracts`).
  - **`@synclane/guard`**: Telemetry collector, `useGuardedSyncExternalStore`, Shadow DOM Dev HUD, Vite instrumentation plugin (`./vite`), and CI regression assertions (`./test`).
  - **`@synclane/signals`**: Zero-peer-dependency transition-aware MVCC signal adapters for Solid (`./solid`), Svelte 4/5 (`./svelte`), Vue 3 (`./vue`), Angular Signals (`./angular`), and TC39 Signals (`./tc39`).

### Patch Changes

- Updated dependencies [8763ea8]
  - @synclane/core@0.2.0
