# @synclane/signals

Transition-aware MVCC signal adapters for **Solid**, **Svelte 4/5**, **Vue 3**, **Angular Signals**, and **TC39 Signals** powered by `@synclane/core`—with zero hard runtime framework dependencies.

## Install

```bash
pnpm add @synclane/core @synclane/signals
```

## Subpath Exports

- `@synclane/signals` — `createEpochSignalBridge` + all framework adapters
- `@synclane/signals/solid` — `createSolidStoreSignal` (`createSignal`, `onCleanup`, `startTransition`)
- `@synclane/signals/svelte` — `createSvelteStore` (`$store` readable contract) & `bindSvelteRune` (Svelte 5 `$state`)
- `@synclane/signals/vue` — `createVueStoreRef` (`shallowRef`, `onScopeDispose`)
- `@synclane/signals/angular` — `createAngularStoreSignal` (`signal`, `DestroyRef`)
- `@synclane/signals/tc39` — `createTC39StoreSignal` (`Signal.State` / `signal-polyfill`)
