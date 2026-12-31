# @synclane/guard

Dev/CI profiler for React `useSyncExternalStore` de-optimizations: Vite instrumentation plugin, Shadow DOM Sync-Fallback HUD, cross-MFE blame traces (`sourceMfe + epoch`), and Vitest/Playwright CI assertions.

## Install

```bash
pnpm add -D @synclane/guard
```

## Subpath Exports

- `@synclane/guard` — `createGuardCollector`, `mountGuardHud`, `useGuardedSyncExternalStore`, `probeSnapshotStability`
- `@synclane/guard/vite` — `synclaneGuardPlugin` Vite plugin (optional `includeNodeModules` for `zustand`/`react-redux`)
- `@synclane/guard/test` — `createGuardSession` (`expectNoSyncFallbacks`, `expectNoFreshSnapshots`, `expectNoEvictedReads`, `expectClean`)
