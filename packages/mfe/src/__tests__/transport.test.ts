import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { describe, expect, it } from 'vitest';
import { attachEpochTransport } from '../transport.js';
import type { EpochTransportChannel } from '../transport.js';

function createMemoryChannelPair(): [EpochTransportChannel, EpochTransportChannel] {
  const listenersA = new Set<(e: MessageEvent<unknown>) => void>();
  const listenersB = new Set<(e: MessageEvent<unknown>) => void>();

  const portA: EpochTransportChannel = {
    postMessage(msg) {
      for (const l of listenersB) l({ data: msg } as MessageEvent<unknown>);
    },
    addEventListener(_type, listener) {
      listenersA.add(listener);
    },
    removeEventListener(_type, listener) {
      listenersA.delete(listener);
    },
  };

  const portB: EpochTransportChannel = {
    postMessage(msg) {
      for (const l of listenersA) l({ data: msg } as MessageEvent<unknown>);
    },
    addEventListener(_type, listener) {
      listenersB.add(listener);
    },
    removeEventListener(_type, listener) {
      listenersB.delete(listener);
    },
  };

  return [portA, portB];
}

describe('attachEpochTransport (BroadcastChannel / MessagePort sync)', () => {
  it('syncs commits bidirectionally without echo loops and preserves remote sourceMfe attribution', () => {
    const [portA, portB] = createMemoryChannelPair();

    const storeA = createMVCCStore({
      id: 'shared-session',
      initialState: { user: 'anon', count: 0 },
      bus: createSyncLaneBus(),
    });
    const storeB = createMVCCStore({
      id: 'shared-session',
      initialState: { user: 'anon', count: 0 },
      bus: createSyncLaneBus(),
    });

    const tA = attachEpochTransport(storeA, {
      channel: portA,
      nodeId: 'shell-tab',
      remoteSourcePrefix: 'iframe',
    });
    const tB = attachEpochTransport(storeB, {
      channel: portB,
      nodeId: 'checkout-iframe',
      remoteSourcePrefix: 'shell',
    });

    storeA.commit({ user: 'ada', count: 1 }, { sourceMfe: 'auth-mfe', lane: 'urgent' });

    expect(storeA.getHead().epoch).toBe(1);
    expect(storeB.getHead().epoch).toBe(1);
    expect(storeB.getState()).toEqual({ user: 'ada', count: 1 });
    expect(storeB.getHead().meta.sourceMfe).toBe('shell:auth-mfe');

    // Reply from B -> syncs to A without echoing back to B
    storeB.commit({ user: 'ada', count: 2 }, { sourceMfe: 'cart-mfe', lane: 'transition' });

    expect(storeA.getHead().epoch).toBe(2);
    expect(storeB.getHead().epoch).toBe(2);
    expect(storeA.getState()).toEqual({ user: 'ada', count: 2 });
    expect(storeA.getHead().meta.sourceMfe).toBe('iframe:cart-mfe');

    tA.dispose();
    tB.dispose();
  });

  it('hydrates a late-joining iframe/tab automatically via synclane:hello -> synclane:sync handshake', () => {
    const [portHost, portLate] = createMemoryChannelPair();

    const hostStore = createMVCCStore({
      id: 'theme-store',
      initialState: { mode: 'light' },
      bus: createSyncLaneBus(),
    });

    const tHost = attachEpochTransport(hostStore, {
      channel: portHost,
      nodeId: 'host',
    });

    // Host advances to epoch 2 before the late-joining iframe attaches
    hostStore.commit({ mode: 'dim' }, { sourceMfe: 'settings' });
    hostStore.commit({ mode: 'dark' }, { sourceMfe: 'settings' });

    const lateStore = createMVCCStore({
      id: 'theme-store',
      initialState: { mode: 'light' },
      bus: createSyncLaneBus(),
    });

    const tLate = attachEpochTransport(lateStore, {
      channel: portLate,
      nodeId: 'late-iframe',
    });

    expect(lateStore.getState()).toEqual({ mode: 'dark' });

    tHost.dispose();
    tLate.dispose();
  });
});
