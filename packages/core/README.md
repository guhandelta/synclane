# @synclane/core

Zero-dependency MVCC external store kernel, SSR-safe global MFE bus, WeakMap-memoized Schema Lenses, and Proxy-tracked `createStableSnapshot`.

## Install

```bash
pnpm add @synclane/core
```

## Subpath Exports

- `@synclane/core` — `createMVCCStore`, `getSyncLaneBus`, `createSyncLaneBus`, `createStableSnapshot`, `shallowEqual`
- `@synclane/core/snapshot` — standalone `<1KB` `createStableSnapshot` & `shallowEqual`
- `@synclane/core/server` — `AsyncLocalStorage`-backed `runWithServerBus`, `getServerBus`, `createServerBus` for leak-free SSR
