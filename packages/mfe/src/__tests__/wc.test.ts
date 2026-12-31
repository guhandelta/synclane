import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { describe, expect, it, vi } from 'vitest';
import { bindElementToStore } from '../wc.js';

describe('bindElementToStore (Web Components controller)', () => {
  it('handles out-of-order MFE mounting via storeId and coalesces rapid transition commits', async () => {
    const bus = createSyncLaneBus();
    const el = document.createElement('div');
    const renderSpy = vi.fn((val: { count: number }, _epoch: number, target: Element) => {
      target.textContent = String(val.count);
    });

    // Mount Web Component BEFORE the store is registered on the bus
    const controller = bindElementToStore<{ count: number; theme: string }, { count: number }>(
      el,
      {
        storeId: 'shared-cart',
        bus,
        lane: 'transition',
        selector: (s) => ({ count: s.count }),
        onRender: renderSpy,
      },
    );

    expect(controller.isConnected()).toBe(false);
    expect(renderSpy).not.toHaveBeenCalled();

    // Producer MFE registers the store later -> immediate hydration paint
    const store = createMVCCStore({
      id: 'shared-cart',
      initialState: { count: 1, theme: 'light' },
      bus,
    });

    expect(controller.isConnected()).toBe(true);
    expect(el.textContent).toBe('1');
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // Rapid burst of mutations coalesces into a single scheduled DOM paint
    store.commit((s) => ({ ...s, count: 2 }));
    store.commit((s) => ({ ...s, count: 3 }));
    store.commit((s) => ({ ...s, count: 4 }));

    await new Promise((r) => setTimeout(r, 20));
    expect(el.textContent).toBe('4');
    expect(renderSpy).toHaveBeenCalledTimes(2);

    // Unrelated slice mutation (theme) does NOT re-render thanks to createStableSnapshot
    store.commit((s) => ({ ...s, theme: 'dark' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(renderSpy).toHaveBeenCalledTimes(2);

    controller.dispose();
    expect(controller.isConnected()).toBe(false);
  });

  it('supports urgent synchronous lane and versioned Schema Lenses', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'wc-lens',
      initialState: { first: 'Grace', last: 'Hopper' },
      bus,
    });
    store.registerLens({
      version: 'v1',
      project: (s) => `${s.first} ${s.last}`,
    });

    const el = document.createElement('span');
    const controller = bindElementToStore<{ first: string; last: string }, string>(el, {
      store,
      lensVersion: 'v1',
      lane: 'urgent',
      onRender: (name, _epoch, node) => {
        node.textContent = name;
      },
    });

    expect(el.textContent).toBe('Grace Hopper');

    store.commit({ first: 'Margaret', last: 'Hamilton' });
    // Urgent lane renders synchronously without awaiting timers
    expect(el.textContent).toBe('Margaret Hamilton');
    expect(controller.getSnapshot()).toBe('Margaret Hamilton');

    controller.dispose();
  });
});
