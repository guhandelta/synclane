import { createMVCCStore } from '@synclane/core';

export interface CatalogState {
  readonly tab: 'overview' | 'analytics';
  readonly tick: number;
  readonly lastWriter: string;
}

export const catalogStore = createMVCCStore<CatalogState>({
  id: 'demo-catalog',
  initialState: {
    tab: 'overview',
    tick: 0,
    lastWriter: 'shell',
  },
  maxHistory: 32,
  defaultSourceMfe: 'react-catalog-mfe',
});

catalogStore.registerLens({
  version: 'v1',
  project: (s) => ({
    summary: `Tab: ${s.tab} · Tick #${s.tick} (by ${s.lastWriter})`,
  }),
});
