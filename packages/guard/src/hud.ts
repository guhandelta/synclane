import type { Unsubscribe } from '@synclane/core';
import type { GuardCollector, GuardFinding, GuardSummary } from './collector.js';

export interface GuardHudOptions {
  /** DOM container to mount into. Defaults to `document.body`. */
  container?: HTMLElement;
  /** Corner placement for the floating HUD. Defaults to `'bottom-right'`. */
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  /** Maximum recent blame entries displayed in the feed. Defaults to 8. */
  maxVisible?: number;
}

const POSITION_STYLES: Record<NonNullable<GuardHudOptions['position']>, string> = {
  'bottom-right': 'bottom:16px;right:16px;',
  'bottom-left': 'bottom:16px;left:16px;',
  'top-right': 'top:16px;right:16px;',
  'top-left': 'top:16px;left:16px;',
};

/**
 * Mounts a Shadow-DOM-isolated floating Dev HUD displaying live Sync-Fallback counts,
 * fresh-reference warnings, evicted reads, and cross-MFE blame traces (`sourceMfe + epoch`).
 */
export function mountGuardHud(
  collector: GuardCollector,
  options?: GuardHudOptions,
): Unsubscribe {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const container = options?.container ?? document.body;
  const position = options?.position ?? 'bottom-right';
  const maxVisible = options?.maxVisible ?? 8;

  const host = document.createElement('div');
  host.setAttribute('data-synclane-guard-hud', 'true');
  host.style.cssText = `position:fixed;${POSITION_STYLES[position]}z-index:2147483647;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;`;

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .panel{width:340px;background:#141418;color:#f3f4f6;border:1px solid #2e2e38;border-radius:10px;box-shadow:0 12px 30px rgba(0,0,0,.45);overflow:hidden;font-size:12px;}
    .hdr{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#1e1e26;border-bottom:1px solid #2e2e38;}
    .title{font-weight:700;color:#fbbf24;letter-spacing:.3px;}
    .btn{background:#2b2b36;color:#e5e7eb;border:none;border-radius:4px;padding:2px 7px;cursor:pointer;font-size:11px;}
    .btn:hover{background:#3b3b49;}
    .metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;padding:8px 10px;border-bottom:1px solid #2e2e38;}
    .metric{background:#1c1c24;border-radius:6px;padding:6px;text-align:center;}
    .num{font-size:15px;font-weight:700;display:block;}
    .ok{color:#34d399;} .warn{color:#f87171;}
    .lbl{font-size:10px;color:#9ca3af;}
    .feed{max-height:190px;overflow:auto;padding:6px 10px;display:flex;flex-direction:column;gap:5px;}
    .item{background:#1c1c24;border-left:3px solid #f87171;padding:5px 7px;border-radius:4px;line-height:1.35;}
    .meta{font-size:10px;color:#9ca3af;margin-top:2px;}
    .empty{color:#6b7280;text-align:center;padding:12px 0;}
  `;

  const panel = document.createElement('div');
  panel.className = 'panel';

  const hdr = document.createElement('div');
  hdr.className = 'hdr';
  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = 'SyncLane Guard';
  const clearBtn = document.createElement('button');
  clearBtn.className = 'btn';
  clearBtn.textContent = 'Clear';
  clearBtn.addEventListener('click', () => collector.clear());
  hdr.append(title, clearBtn);

  const metrics = document.createElement('div');
  metrics.className = 'metrics';

  const feed = document.createElement('div');
  feed.className = 'feed';

  panel.append(hdr, metrics, feed);
  shadow.append(style, panel);
  container.appendChild(host);

  const render = (summary: GuardSummary, findings: readonly GuardFinding[]): void => {
    metrics.innerHTML = `
      <div class="metric"><span class="num ${summary.syncFallbacks > 0 ? 'warn' : 'ok'}">${summary.syncFallbacks}</span><span class="lbl">Sync Fallbacks</span></div>
      <div class="metric"><span class="num ${summary.freshSnapshotRefs > 0 ? 'warn' : 'ok'}">${summary.freshSnapshotRefs}</span><span class="lbl">Fresh Refs</span></div>
      <div class="metric"><span class="num">${summary.totalCommits}</span><span class="lbl">Commits</span></div>
    `;

    feed.innerHTML = '';
    const recent = findings.slice(-maxVisible).reverse();
    if (recent.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No concurrent de-opts detected.';
      feed.appendChild(empty);
      return;
    }

    for (const f of recent) {
      const item = document.createElement('div');
      item.className = 'item';
      const msg = document.createElement('div');
      msg.textContent = f.message;
      const meta = document.createElement('div');
      meta.className = 'meta';
      const parts: string[] = [f.type];
      if (f.sourceMfe) parts.push(`mfe:${f.sourceMfe}`);
      if (f.storeId) parts.push(`${f.storeId}${f.epoch !== undefined ? `@T${f.epoch}` : ''}`);
      meta.textContent = parts.join(' · ');
      item.append(msg, meta);
      feed.appendChild(item);
    }
  };

  render(collector.getSummary(), collector.getFindings());
  const unsub = collector.subscribe((_finding, summary) => {
    render(summary, collector.getFindings());
  });

  return () => {
    unsub();
    host.remove();
  };
}
