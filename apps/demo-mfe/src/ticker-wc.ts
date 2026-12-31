import { bindElementToStore } from '@synclane/mfe/wc';
import type { ElementStoreController } from '@synclane/mfe/wc';
import { catalogStore } from './store.js';
import type { CatalogState } from './store.js';

/**
 * Framework-less Shadow DOM Web Component MFE that discovers the shared MVCC store
 * on the global Symbol bus and emits live background commits.
 */
export class MfeTickerElement extends HTMLElement {
  private controller: ElementStoreController<{ summary: string }> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  connectedCallback(): void {
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <div style="padding:14px;border:1px solid #2d3348;border-radius:10px;background:#171b26;">
        <div style="font-size:12px;color:#93c5fd;font-weight:600;margin-bottom:6px;">
          Web Component MFE (&lt;mfe-ticker-wc&gt; · Shadow DOM)
        </div>
        <div id="status" style="font-family:monospace;font-size:13px;color:#e5e7eb;margin-bottom:10px;"></div>
        <button id="toggle" style="background:#2563eb;color:#fff;border:none;padding:6px 12px;border-radius:6px;cursor:pointer;">
          Start Background Ticker (150ms)
        </button>
      </div>
    `;

    const statusEl = shadow.querySelector('#status')!;
    const btn = shadow.querySelector('#toggle') as HTMLButtonElement;

    this.controller = bindElementToStore<CatalogState, { summary: string }>(this, {
      storeId: 'demo-catalog',
      lensVersion: 'v1',
      lane: 'transition',
      onRender: (view, epoch) => {
        statusEl.textContent = `${view.summary} [Epoch T${epoch}]`;
      },
    });

    btn.addEventListener('click', () => {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
        btn.textContent = 'Start Background Ticker (150ms)';
        return;
      }
      btn.textContent = 'Stop Background Ticker';
      this.timer = setInterval(() => {
        catalogStore.commit(
          (prev) => ({
            ...prev,
            tick: prev.tick + 1,
            lastWriter: 'mfe-ticker-wc',
          }),
          { sourceMfe: 'mfe-ticker-wc', lane: 'urgent', reason: 'background-tick' },
        );
      }, 150);
    });
  }

  disconnectedCallback(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.controller?.dispose();
    this.controller = null;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('mfe-ticker-wc')) {
  customElements.define('mfe-ticker-wc', MfeTickerElement);
}
