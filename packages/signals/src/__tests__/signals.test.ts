import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { describe, expect, it, vi } from 'vitest';
import { createAngularStoreSignal } from '../angular.js';
import { createSolidStoreSignal } from '../solid.js';
import { bindSvelteRune, createSvelteStore } from '../svelte.js';
import { createTC39StoreSignal } from '../tc39.js';
import { createVueStoreRef } from '../vue.js';

describe('@synclane/signals adapters', () => {
  it('SolidJS adapter schedules updates through startTransition, supports epoch pinning, and cleans up via onCleanup', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'solid-store',
      initialState: { count: 0, unrelated: 'a' },
      bus,
    });

    const cleanups: Array<() => void> = [];
    const transitionSpy = vi.fn((fn: () => void) => fn());
    const setSpy = vi.fn();

    const [getCount, controls] = createSolidStoreSignal(store, {
      selector: (s) => ({ count: s.count }),
      lane: 'transition',
      solid: {
        createSignal<T>(initial: T) {
          let value = initial;
          return [
            () => value,
            (next: T | ((prev: T) => T)) => {
              value = typeof next === 'function' ? (next as (p: T) => T)(value) : next;
              setSpy(value);
              return value;
            },
          ] as const;
        },
        onCleanup: (fn) => {
          cleanups.push(fn);
        },
        startTransition: transitionSpy,
      },
    });

    expect(getCount()).toEqual({ count: 0 });

    // Unrelated commit must not dirty the Solid signal
    store.commit((s) => ({ ...s, unrelated: 'b' }));
    expect(setSpy).not.toHaveBeenCalled();

    // Pin epoch during a coordinated cross-MFE transition -> freezes updates until unpin
    const unpin = controls.pin();
    store.commit((s) => ({ ...s, count: 1 }));
    store.commit((s) => ({ ...s, count: 2 }));
    expect(getCount()).toEqual({ count: 0 });

    // Unpin reconciles cleanly to HEAD through Solid's startTransition
    unpin();
    expect(transitionSpy).toHaveBeenCalled();
    expect(getCount()).toEqual({ count: 2 });
    expect(store.getPinCount()).toBe(0);

    // onCleanup tears down subscription
    for (const fn of cleanups) fn();
    store.commit((s) => ({ ...s, count: 99 }));
    expect(getCount()).toEqual({ count: 2 });
  });

  it('Svelte 4/5 readable store & $state rune binding coalesce rapid transition commits', async () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'svelte-store',
      initialState: { query: 'init', tick: 0 },
      bus,
    });

    const readable = createSvelteStore(store, {
      selector: (s) => s.query,
      lane: 'transition',
    });

    const received: string[] = [];
    const unsub = readable.subscribe((val) => received.push(val));
    expect(received).toEqual(['init']);

    // Rapid burst coalesces into one transition notification
    store.commit((s) => ({ ...s, query: 'r' }));
    store.commit((s) => ({ ...s, query: 're' }));
    store.commit((s) => ({ ...s, query: 'react' }));

    await new Promise((r) => setTimeout(r, 20));
    expect(received).toEqual(['init', 'react']);

    unsub();
    readable.dispose();

    // Svelte 5 rune binding on urgent lane
    let runeValue = 0;
    const binding = bindSvelteRune(store, {
      selector: (s) => s.tick,
      lane: 'urgent',
      set: (next) => {
        runeValue = next;
      },
    });
    expect(binding.initial).toBe(0);

    store.commit((s) => ({ ...s, tick: 7 }));
    expect(runeValue).toBe(7);
    binding.dispose();
  });

  it('Vue 3 shallowRef adapter updates reactively and auto-disposes via onScopeDispose', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'vue-store',
      initialState: { theme: 'light', count: 1 },
      bus,
    });

    const scopeDisposers: Array<() => void> = [];
    const { ref } = createVueStoreRef(store, {
      selector: (s) => s.theme,
      lane: 'urgent',
      vue: {
        shallowRef: <T,>(value: T) => ({ value }),
        onScopeDispose: (fn) => {
          scopeDisposers.push(fn);
        },
      },
    });

    expect(ref.value).toBe('light');
    store.commit((s) => ({ ...s, theme: 'dark' }));
    expect(ref.value).toBe('dark');

    for (const fn of scopeDisposers) fn();
    store.commit((s) => ({ ...s, theme: 'solarized' }));
    expect(ref.value).toBe('dark');
  });

  it('Angular Signals adapter updates read-only signal and cleans up via DestroyRef', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'angular-store',
      initialState: { items: ['a'], open: false },
      bus,
    });

    const destroyCbs: Array<() => void> = [];
    const { signal } = createAngularStoreSignal(store, {
      selector: (s) => s.items.length,
      lane: 'urgent',
      angular: {
        signal<T>(initial: T) {
          let val = initial;
          const fn = (() => val) as { (): T; set(v: T): void; asReadonly(): () => T };
          fn.set = (v: T) => {
            val = v;
          };
          fn.asReadonly = () => () => val;
          return fn;
        },
        destroyRef: {
          onDestroy: (cb) => {
            destroyCbs.push(cb);
            return () => {};
          },
        },
      },
    });

    expect(signal()).toBe(1);
    store.commit((s) => ({ ...s, items: ['a', 'b', 'c'] }));
    expect(signal()).toBe(3);

    for (const cb of destroyCbs) cb();
    store.commit((s) => ({ ...s, items: [] }));
    expect(signal()).toBe(3);
  });

  it('TC39 Signals adapter supports custom Signal.State constructors and Schema Lenses', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'tc39-store',
      initialState: { first: 'Alan', last: 'Turing' },
      bus,
    });
    store.registerLens({
      version: 'v1',
      project: (s) => `${s.first} ${s.last}`,
    });

    class MockTC39State<T> {
      #value: T;
      constructor(initial: T) {
        this.#value = initial;
      }
      get(): T {
        return this.#value;
      }
      set(next: T): void {
        this.#value = next;
      }
    }

    const handle = createTC39StoreSignal<{ first: string; last: string }, string>(store, {
      lensVersion: 'v1',
      lane: 'urgent',
      StateConstructor: MockTC39State,
    });

    expect(handle.signal.get()).toBe('Alan Turing');

    store.commit({ first: 'Ada', last: 'Lovelace' });
    expect(handle.signal.get()).toBe('Ada Lovelace');

    handle.dispose();
  });
});
