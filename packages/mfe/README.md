# @synclane/mfe

Polyglot microfrontend & monorepo utilities for `@synclane/core`: Web Components reactive controller (`scheduler.postTask`), `BroadcastChannel` / `MessagePort` epoch transport, and typed slice ownership contracts.

## Install

```bash
pnpm add @synclane/core @synclane/mfe
```

## Subpath Exports

- `@synclane/mfe` — all utilities
- `@synclane/mfe/wc` — `bindElementToStore` for Shadow DOM / Web Components with out-of-order `onStoreAvailable` discovery
- `@synclane/mfe/transport` — `attachEpochTransport` for cross-tab, iframe, and Web Worker epoch sync
- `@synclane/mfe/contracts` — `defineSliceContract`, `createScopedMfeClient`, `SliceOwnershipError`, `SliceValidationError`
