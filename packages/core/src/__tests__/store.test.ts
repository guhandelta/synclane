import { describe, expect, it, vi } from 'vitest';
import { createSyncLaneBus } from '../bus.js';
import { createMVCCStore } from '../store.js';
import type { TelemetryEvent } from '../types.js';

describe('createMVCCStore', () => {
  it('commits immutable snapshots with monotonically increasing epochs and skips Object.is no-ops', () => {
    const bus = createSyncLaneBus();
    const events: TelemetryEvent[] = [];
    bus.attachTelemetry((e) => events.push(e));

    const store = createMVCCStore({
      id: 'counter',
      initialState: { count: 0, label: 'init' },
      bus,
      defaultSourceMfe: 'shell',
    });

    const listener = vi.fn();
    store.subscribe(listener);

    expect(store.getHead().epoch).toBe(0);
    expect(store.getState()).toEqual({ count: 0, label: 'init' });

    // No-op commit returning the same reference
    const sameRef = store.commit((prev) => prev);
    expect(sameRef.epoch).toBe(0);
    expect(listener).not.toHaveBeenCalled();

    // Real commit
    const r1 = store.commit((prev) => ({ ...prev, count: 1 }), {
      sourceMfe: 'catalog-mfe',
      lane: 'transition',
      reason: 'increment',
    });

    expect(r1.epoch).toBe(1);
    expect(r1.meta.sourceMfe).toBe('catalog-mfe');
    expect(r1.meta.lane).toBe('transition');
    expect(r1.meta.reason).toBe('increment');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.type === 'commit' && e.epoch === 1)).toBe(true);
  });

  it('bounds history with FIFO eviction and emits epoch_evicted_read fallback to HEAD', () => {
    const bus = createSyncLaneBus();
    const events: TelemetryEvent[] = [];
    bus.attachTelemetry((e) => events.push(e));

    const store = createMVCCStore({
      id: 'ring',
      initialState: { n: 0 },
      maxHistory: 3,
      bus,
    });

    store.commit({ n: 1 });
    store.commit({ n: 2 });
    store.commit({ n: 3 });
    store.commit({ n: 4 });

    // Only epochs 2, 3, 4 should remain
    expect(store.getHistory().map((r) => r.epoch)).toEqual([2, 3, 4]);
    expect(store.hasEpoch(0)).toBe(false);
    expect(store.hasEpoch(1)).toBe(false);
    expect(store.hasEpoch(2)).toBe(true);

    // Reading an evicted epoch falls back safely to HEAD and emits telemetry
    const fallback = store.getSnapshotAt(0);
    expect(fallback.epoch).toBe(4);
    expect(fallback.state).toEqual({ n: 4 });
    expect(
      events.some(
        (e) =>
          e.type === 'epoch_evicted_read' &&
          e.requestedEpoch === 0 &&
          e.fallbackEpoch === 4,
      ),
    ).toBe(true);
  });

  it('protects pinned epochs from ring-buffer eviction until unpinned', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'pinned-store',
      initialState: { n: 0 },
      maxHistory: 2,
      bus,
    });

    const r1 = store.commit({ n: 1 });
    const unpinA = store.pinEpoch(r1.epoch);
    const unpinB = store.pinEpoch(r1.epoch);
    expect(store.getPinCount(r1.epoch)).toBe(2);

    // Push well past maxHistory
    store.commit({ n: 2 });
    store.commit({ n: 3 });
    store.commit({ n: 4 });

    // Epoch 1 must still be retained while pinned
    expect(store.hasEpoch(1)).toBe(true);
    expect(store.getSnapshotAt(1).state).toEqual({ n: 1 });

    // Releasing one lease keeps it pinned (idempotent double-call safe)
    unpinA();
    unpinA();
    expect(store.getPinCount(1)).toBe(1);
    expect(store.hasEpoch(1)).toBe(true);

    // Releasing the final lease triggers vacuum and evicts epoch 1
    unpinB();
    expect(store.getPinCount(1)).toBe(0);
    expect(store.hasEpoch(1)).toBe(false);
    expect(store.getHistory().map((r) => r.epoch)).toEqual([3, 4]);
  });

  it('force-expires leaked leases older than maxPinMs and emits pin_expired', () => {
    let clock = 1000;
    const bus = createSyncLaneBus();
    const events: TelemetryEvent[] = [];
    bus.attachTelemetry((e) => events.push(e));

    const store = createMVCCStore({
      id: 'ttl-store',
      initialState: { n: 0 },
      maxHistory: 2,
      maxPinMs: 5000,
      bus,
      now: () => clock,
    });

    const r1 = store.commit({ n: 1 });
    store.pinEpoch(r1.epoch);

    clock += 2000;
    store.commit({ n: 2 });
    store.commit({ n: 3 });
    // Still within maxPinMs (2000 <= 5000) -> retained
    expect(store.hasEpoch(1)).toBe(true);

    // Advance past maxPinMs -> vacuum force-expires lease
    clock += 4000;
    store.commit({ n: 4 });

    expect(store.hasEpoch(1)).toBe(false);
    expect(store.getPinCount(1)).toBe(0);
    expect(
      events.some((e) => e.type === 'pin_expired' && e.epoch === 1),
    ).toBe(true);
  });

  it('memoizes SchemaLens projections via WeakMap to guarantee Object.is stability', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'user-store',
      initialState: { firstName: 'Ada', lastName: 'Lovelace', role: 'admin' },
      bus,
    });

    const projectSpy = vi.fn((s: { firstName: string; lastName: string; role: string }) => ({
      fullName: `${s.firstName} ${s.lastName}`,
    }));

    store.registerLens({
      version: 'v1',
      project: projectSpy,
    });

    const viewA = store.readLens<{ fullName: string }>('v1');
    const viewB = store.readLens<{ fullName: string }>('v1');

    expect(Object.is(viewA, viewB)).toBe(true);
    expect(viewA).toEqual({ fullName: 'Ada Lovelace' });
    expect(projectSpy).toHaveBeenCalledTimes(1);

    // Commit a new epoch and verify both historical and HEAD lenses remain referentially stable
    store.commit((s) => ({ ...s, firstName: 'Grace' }));
    const viewEpoch0 = store.readLens<{ fullName: string }>('v1', 0);
    const viewEpoch1A = store.readLens<{ fullName: string }>('v1', 1);
    const viewEpoch1B = store.readLens<{ fullName: string }>('v1');

    expect(Object.is(viewEpoch0, viewA)).toBe(true);
    expect(Object.is(viewEpoch1A, viewEpoch1B)).toBe(true);
    expect(viewEpoch1A).toEqual({ fullName: 'Grace Lovelace' });
    expect(projectSpy).toHaveBeenCalledTimes(2);
  });
});
