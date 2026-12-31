import { getSyncLaneBus } from '@synclane/core';
import type { MVCCStore, Unsubscribe } from '@synclane/core';
import { createSvelteStore } from '@synclane/signals/svelte';
import { createTC39StoreSignal } from '@synclane/signals/tc39';
import type { CatalogState } from './store.js';

interface V1LensOutput {
  readonly summary: string;
}

/**
 * Polyglot Signal-Framework MFE widget (`<mfe-signals-wc>`) demonstrating
 * `@synclane/signals` (TC39 Signal.State + Svelte readable store contracts)
 * reading the shared `demo-catalog` MVCC store on the transition lane with
 * interactive epoch pinning.
 */
export class MfeSignalsElement extends HTMLElement {
  private readonly shadow: ShadowRoot;
  private disposeBus?: Unsubscribe;
  private disposeSvelte?: Unsubscribe;
  private disposeTc39?: Unsubscribe;
  private unpinFn: Unsubscribe | null = null;
  private renderCount = 0;

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    const bus = getSyncLaneBus();
    this.disposeBus = bus.onStoreAvailable<CatalogState>('demo-catalog', (store) => {
      this.mountSignals(store);
    });
  }

  disconnectedCallback(): void {
    this.unpinFn?.();
    this.unpinFn = null;
    this.disposeSvelte?.();
    this.disposeTc39?.();
    this.disposeBus?.();
  }

  private mountSignals(store: MVCCStore<CatalogState>): void {
    const tc39Handle = createTC39StoreSignal<CatalogState, V1LensOutput>(store, {
      lensVersion: 'v1',
      lane: 'transition',
    });

    const readable = createSvelteStore(store, {
      selector: (s) => ({ tab: s.tab, tick: s.tick }),
      lane: 'transition',
    });

    this.disposeTc39 = tc39Handle.dispose;

    const render = (snap: { tab: string; tick: number }) => {
      this.renderCount += 1;
      const lensSummary = tc39Handle.signal.get().summary;
      const pinned = this.unpinFn !== null;

      this.shadow.innerHTML = `
        <style>
          :host { display: block; font-family: system-ui, sans-serif; }
          .card { padding: 14px; border: 1px solid #2d3348; border-radius: 10px; background: #171b26; color: #f3f4f6; }
          .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
          .badge { font-size: 12px; color: #a78bfa; font-weight: 600; }
          .meta { font-size: 12px; color: #9ca3af; margin-top: 6px; }
          .lens { font-size: 13px; color: #e2e8f0; margin-top: 8px; padding: 6px 8px; background: #0f1117; border-radius: 6px; }
          button { background: ${pinned ? '#7c3aed' : '#312e81'}; color: #fff; border: 0; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px; }
        </style>
        <div class="card">
          <div class="row">
            <span class="badge">Signals MFE (@synclane/signals · TC39 + Svelte Store)</span>
            <button id="pin-btn">${pinned ? 'Unpin & Reconcile to HEAD' : 'Pin Current Epoch'}</button>
          </div>
          <div class="lens">${lensSummary}</div>
          <div class="meta">
            Lane: transition · Tab: <strong>${snap.tab}</strong> · Tick: <strong>#${snap.tick}</strong> · Signal updates: ${this.renderCount} · Store pins: ${store.getPinCount()}
          </div>
        </div>
      `;

      this.shadow.getElementById('pin-btn')?.addEventListener('click', () => {
        if (this.unpinFn) {
          const release = this.unpinFn;
          this.unpinFn = null;
          release();
        } else {
          const releaseSvelte = readable.pin();
          const releaseTc39 = tc39Handle.pin();
          this.unpinFn = () => {
            releaseSvelte();
            releaseTc39();
          };
          render(snap);
        }
      });
    };

    const unsub = readable.subscribe((snap) => render(snap));
    this.disposeSvelte = () => {
      unsub();
      readable.dispose();
    };
  }
}

if (!customElements.get('mfe-signals-wc')) {
  customElements.define('mfe-signals-wc', MfeSignalsElement);
}
