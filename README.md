# @synclane/*

**MVCC External Store & Cross-MFE State Bus for Concurrent React, Monorepos, and Polyglot Microfrontends.**

`@synclane/*` brings database-style Multi-Version Concurrency Control (MVCC) to frontend state so external stores stop forcing blocking synchronous fallbacks, flashing `<Suspense>` boundaries, or tearing across microfrontends.

## Key Capabilities

- **Bounded MVCC Snapshot Ring Buffer**: Stores immutable snapshots keyed by monotonically increasing `Epoch` numbers with reference-counted lease pinning (`pinEpoch`) and TTL vacuuming.
- **Zero-Config Global Symbol Bus**: Anchored on `globalThis[Symbol.for('@synclane/bus:v1')]` in browsers (with `AsyncLocalStorage` isolation on SSR servers via `@synclane/core/server`) so polyglot MFEs share stores and telemetry without bundler singleton hacks.
- **Versioned Schema Lenses**: `WeakMap`-memoized projections (`readLens('v1')`) enabling independent MFE deployments while preserving `Object.is` referential stability.
- **Proxy-Tracked Snapshot Memoization (`@synclane/core/snapshot`)**: Prevents `getSnapshot` fresh-reference caching errors automatically.

## Workspace Packages

| Package | Subpaths | Description |
| :--- | :--- | :--- |
| `@synclane/core` | `.`, `./snapshot`, `./server` | Zero-dependency MVCC kernel, lease pinning, SSR-safe bus, Schema Lenses, and `createStableSnapshot` |
| `@synclane/react` | `.`, `./zustand`, `./redux` | React 18/19 concurrent bridge (`<SyncLaneBoundary>`, `useHead`, `useConcurrent`, `useLens`, `wrapZustand`, `wrapRedux`) |
| `@synclane/signals` | `.`, `./solid`, `./svelte`, `./vue`, `./angular`, `./tc39` | Transition-aware MVCC signal adapters with cross-MFE epoch pinning and zero hard framework deps |
| `@synclane/mfe` | `.`, `./wc`, `./transport`, `./contracts` | Web Components controller (`scheduler.postTask`), `BroadcastChannel`/`MessagePort` epoch sync, and monorepo slice ownership contracts |
| `@synclane/guard` | `.`, `./vite`, `./test` | Vite instrumentation plugin, Shadow DOM Sync-Fallback HUD, cross-MFE blame traces, and Vitest/Playwright CI assertions |

## Polyglot Demo App

`apps/demo-mfe` runs a React 19 MFE alongside a framework-less Shadow DOM Web Component MFE (`<mfe-ticker-wc>`) with the live `@synclane/guard` HUD:

```bash
pnpm --filter @synclane/demo-mfe dev
```

## Development & Publishing

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test

# Versioning & NPM release (Changesets)
pnpm changeset
pnpm version-packages
pnpm release
```
