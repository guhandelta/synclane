# @synclane/*

**MVCC External Store & Cross-MFE State Bus for Concurrent React, Monorepos, and Polyglot Microfrontends.**

`@synclane/*` brings database-style Multi-Version Concurrency Control (MVCC) to frontend state so external stores stop forcing blocking synchronous fallbacks, flashing `<Suspense>` boundaries, or tearing across microfrontends.

## Key Capabilities

- **Bounded MVCC Snapshot Ring Buffer**: Stores immutable snapshots keyed by monotonically increasing `Epoch` numbers with reference-counted lease pinning (`pinEpoch`) and TTL vacuuming.
- **Zero-Config Global Symbol Bus**: Anchored on `globalThis[Symbol.for('@synclane/bus:v1')]` in browsers (with `AsyncLocalStorage` isolation on SSR servers) so polyglot MFEs share stores and telemetry without bundler singleton hacks.
- **Versioned Schema Lenses**: `WeakMap`-memoized projections (`readLens('v1')`) enabling independent MFE deployments while preserving `Object.is` referential stability.
- **Proxy-Tracked Snapshot Memoization (`@synclane/core/snapshot`)**: Prevents `getSnapshot` fresh-reference caching errors automatically.

## Workspace Packages

| Package | Status | Description |
| :--- | :--- | :--- |
| `@synclane/core` | Active | Zero-dependency MVCC kernel, SSR-safe bus, Schema Lenses, and `createStableSnapshot` |
| `@synclane/react` | Planned | React 18/19 concurrent bridge (`<SyncLaneBoundary>`, `useHead`, `useConcurrent`, `wrapZustand`, `wrapRedux`) |
| `@synclane/mfe` | Planned | Web Components controller, `BroadcastChannel`/`MessagePort` epoch sync, typed slice contracts |
| `@synclane/guard` | Planned | Vite/SWC profiler, Sync-Fallback HUD, cross-MFE blame traces, CI assertions |

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
```
