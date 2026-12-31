import { SyncLaneBoundary, useConcurrent, useHead, useSyncTransition } from '@synclane/react';
import { useState } from 'react';
import { catalogStore } from './store.js';

function HeavyRows({ tab, tick }: { tab: string; tick: number }) {
  const items = Array.from({ length: 120 }, (_, i) => `${tab.toUpperCase()} Row #${i + 1} (T${tick})`);
  return (
    <ul style={{ maxHeight: 160, overflow: 'auto', margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1' }}>
      {items.map((label) => (
        <li key={label}>{label}</li>
      ))}
    </ul>
  );
}

function ReactCatalogMfe({ mode }: { mode: 'concurrent' | 'urgent' }) {
  const [isPending, runTransition] = useSyncTransition();
  const concurrentSnap = useConcurrent(catalogStore, (s) => ({ tab: s.tab, tick: s.tick }));
  const urgentSnap = useHead(catalogStore, (s) => ({ tab: s.tab, tick: s.tick }));
  const snap = mode === 'concurrent' ? concurrentSnap : urgentSnap;

  const switchTab = (nextTab: 'overview' | 'analytics') => {
    runTransition(() => {
      catalogStore.commit(
        (prev) => ({ ...prev, tab: nextTab, lastWriter: 'react-catalog-mfe' }),
        { sourceMfe: 'react-catalog-mfe', lane: 'transition', reason: `switch:${nextTab}` },
      );
    });
  };

  return (
    <div style={{ padding: 14, border: '1px solid #2d3348', borderRadius: 10, background: '#171b26' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: '#34d399', fontWeight: 600 }}>
          React 19 MFE ({mode === 'concurrent' ? 'useConcurrent + SyncLaneBoundary' : 'useHead / uSES'})
        </span>
        {isPending && <span style={{ fontSize: 11, color: '#fbbf24' }}>Transitioning…</span>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button onClick={() => switchTab('overview')}>Overview Tab</button>
        <button onClick={() => switchTab('analytics')}>Analytics Tab</button>
      </div>
      <HeavyRows tab={snap.tab} tick={snap.tick} />
    </div>
  );
}

export function App() {
  const [mode, setMode] = useState<'concurrent' | 'urgent'>('concurrent');

  return (
    <div style={{ maxWidth: 760, margin: '32px auto', padding: '0 16px', display: 'grid', gap: 16 }}>
      <div>
        <h1 style={{ margin: '0 0 6px', fontSize: 22 }}>@synclane/* Polyglot MFE Demo</h1>
        <p style={{ margin: 0, fontSize: 13, color: '#9ca3af' }}>
          Start the Web Component background ticker, pin the Signals MFE epoch or switch tabs in React 19, and watch the SyncLane Guard HUD.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={() => setMode('concurrent')}>Mode: SyncLane Concurrent</button>
        <button onClick={() => setMode('urgent')}>Mode: Standard Urgent (uSES)</button>
      </div>

      {/* Framework-less Web Component MFE */}
      <mfe-ticker-wc />

      {/* Transition-aware Signals MFE (@synclane/signals) */}
      <mfe-signals-wc />

      {/* React 19 MFE wrapped in coordinated MVCC SyncLaneBoundary */}
      <SyncLaneBoundary store={catalogStore}>
        <ReactCatalogMfe mode={mode} />
      </SyncLaneBoundary>
    </div>
  );
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'mfe-ticker-wc': Record<string, never>;
      'mfe-signals-wc': Record<string, never>;
    }
  }
}
