import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { describe, expect, it } from 'vitest';
import { createGuardCollector } from '../collector.js';
import { mountGuardHud } from '../hud.js';
import { probeSnapshotStability } from '../instrument.js';
import { SyncLaneAssertionError, createGuardSession } from '../test.js';
import { synclaneGuardPlugin, transformSyncExternalStoreImports } from '../vite.js';

describe('@synclane/guard', () => {
  it('attributes urgent mid-transition commits to the offending sourceMfe + epoch', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'catalog',
      initialState: { filter: 'all', ticks: 0 },
      bus,
    });

    const collector = createGuardCollector({ bus });

    // Transition-lane commit during an active transition is safe (no sync fallback)
    collector.markTransition(true);
    store.commit((s) => ({ ...s, filter: 'books' }), {
      sourceMfe: 'catalog-react',
      lane: 'transition',
    });
    expect(collector.getSummary().syncFallbacks).toBe(0);

    // Urgent commit from another MFE during an active transition -> sync_fallback with blame
    store.commit((s) => ({ ...s, ticks: 1 }), {
      sourceMfe: 'ticker-wc',
      lane: 'urgent',
      reason: 'price-tick',
    });
    collector.markTransition(false);

    const fallbacks = collector.getFindings('sync_fallback');
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0]?.sourceMfe).toBe('ticker-wc');
    expect(fallbacks[0]?.storeId).toBe('catalog');
    expect(fallbacks[0]?.epoch).toBe(2);
    expect(fallbacks[0]?.reason).toBe('price-tick');

    collector.dispose();
  });

  it('detects fresh-reference getSnapshot violations via probeSnapshotStability', () => {
    const bus = createSyncLaneBus();
    const collector = createGuardCollector({ bus });

    const cached = { ok: true };
    probeSnapshotStability(() => cached, collector, 'Stable.tsx:10');
    expect(collector.getSummary().freshSnapshotRefs).toBe(0);

    // Fresh object returned every call -> flagged immediately
    probeSnapshotStability(() => ({ ok: true }), collector, 'Buggy.tsx:42');
    expect(collector.getSummary().freshSnapshotRefs).toBe(1);
    expect(collector.getFindings('fresh_snapshot_ref')[0]?.callSite).toBe('Buggy.tsx:42');

    collector.dispose();
  });

  it('mounts and updates a Shadow-DOM-isolated HUD and cleans up on dispose', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'hud-store',
      initialState: { n: 0 },
      maxHistory: 1,
      bus,
    });
    const collector = createGuardCollector({ bus });
    const unmount = mountGuardHud(collector);

    const host = document.querySelector('[data-synclane-guard-hud="true"]');
    expect(host).not.toBeNull();
    expect(host?.shadowRoot?.textContent).toContain('SyncLane Guard');
    expect(host?.shadowRoot?.textContent).toContain('No concurrent de-opts detected.');

    // Trigger an evicted read -> HUD updates live
    store.commit({ n: 1 });
    store.commit({ n: 2 });
    store.getSnapshotAt(0);

    expect(host?.shadowRoot?.textContent).toContain('evicted_read');

    unmount();
    expect(document.querySelector('[data-synclane-guard-hud="true"]')).toBeNull();
    collector.dispose();
  });

  it('rewrites useSyncExternalStore imports via synclaneGuardPlugin and respects node_modules rules', () => {
    const src = `import { useState, useSyncExternalStore } from 'react';\nexport const x = useSyncExternalStore;`;
    const rewritten = transformSyncExternalStoreImports(src);
    expect(rewritten).toContain(
      `import { useGuardedSyncExternalStore as useSyncExternalStore } from '@synclane/guard';`,
    );
    expect(rewritten).toContain(`import { useState } from 'react';`);

    const plugin = synclaneGuardPlugin({ includeNodeModules: ['zustand'] });
    expect(plugin.transform(src, '/app/src/App.tsx')).not.toBeNull();
    expect(plugin.transform(src, '/app/node_modules/lodash/index.js')).toBeNull();
    expect(plugin.transform(src, '/app/node_modules/zustand/esm/react.mjs')).not.toBeNull();
    expect(plugin.transform(src, '/app/packages/guard/src/instrument.ts')).toBeNull();
  });

  it('enforces zero sync fallbacks and fresh refs via createGuardSession CI assertions', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'ci-store',
      initialState: { n: 0 },
      bus,
    });
    const session = createGuardSession(bus);

    expect(() => session.expectClean()).not.toThrow();

    session.collector.markTransition(true);
    store.commit({ n: 1 }, { sourceMfe: 'legacy-widget', lane: 'urgent' });
    session.collector.markTransition(false);

    expect(() => session.expectNoSyncFallbacks()).toThrow(SyncLaneAssertionError);
    expect(() => session.expectNoFreshSnapshots()).not.toThrow();

    session.dispose();
  });
});
