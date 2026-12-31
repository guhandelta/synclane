# @synclane/react

React 18/19 concurrent MVCC hooks (`useHead`, `useConcurrent`, `useLens`), `<SyncLaneBoundary>` coordinated epoch pinning, and bidirectional `wrapZustand` / `wrapRedux` adapters.

## Install

```bash
pnpm add @synclane/core @synclane/react
```

## Subpath Exports

- `@synclane/react` — `SyncLaneProvider`, `SyncLaneBoundary`, `useSyncTransition`, `useHead`, `useConcurrent`, `useLens`, `wrapZustand`, `wrapRedux`
- `@synclane/react/zustand` — `wrapZustand` (zero hard dependency on `zustand`)
- `@synclane/react/redux` — `wrapRedux` with `dispatchInLane` (zero hard dependency on `redux`)
