import type { CommitMeta, Epoch, MVCCStore, Unsubscribe } from '@synclane/core';

/**
 * Minimal channel interface compatible with `BroadcastChannel`, `MessagePort`,
 * Worker ports, or custom in-memory/WebSocket adapters.
 */
export interface EpochTransportChannel {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  removeEventListener(
    type: 'message',
    listener: (event: MessageEvent<unknown>) => void,
  ): void;
  start?: () => void;
  close?: () => void;
}

export type EpochWireMessage<T = unknown> =
  | {
      readonly kind: 'synclane:commit';
      readonly storeId: string;
      readonly nodeId: string;
      readonly epoch: Epoch;
      readonly state: T;
      readonly meta: CommitMeta;
    }
  | {
      readonly kind: 'synclane:hello';
      readonly storeId: string;
      readonly nodeId: string;
      readonly localEpoch: Epoch;
    }
  | {
      readonly kind: 'synclane:sync';
      readonly storeId: string;
      readonly nodeId: string;
      readonly targetNodeId: string;
      readonly epoch: Epoch;
      readonly state: T;
      readonly meta: CommitMeta;
    };

export interface AttachEpochTransportOptions {
  /**
   * Transport channel (`BroadcastChannel`, `MessagePort`, or custom adapter).
   * If omitted and `channelName` is provided, a `BroadcastChannel(channelName)` is created.
   */
  channel?: EpochTransportChannel;
  /** Convenience name to auto-open a `BroadcastChannel` when `channel` is omitted. */
  channelName?: string;
  /** Unique identifier for this runtime/tab/iframe node. Defaults to a random ID. */
  nodeId?: string;
  /**
   * Optional prefix applied to incoming remote `sourceMfe` tags (e.g., `'iframe'`).
   * Preserves original `sourceMfe` verbatim when omitted.
   */
  remoteSourcePrefix?: string;
  /**
   * Whether to broadcast a `synclane:hello` handshake on attach so late-joining
   * iframes or tabs hydrate automatically from active peers. Defaults to `true`.
   */
  requestInitialSync?: boolean;
  /** Whether to call `channel.close()` when `dispose()` runs. Defaults to `false` for passed channels, `true` for auto-created BroadcastChannels. */
  closeOnDispose?: boolean;
}

export interface EpochTransportHandle {
  readonly nodeId: string;
  readonly dispose: Unsubscribe;
}

function generateNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `node-${Math.random().toString(36).slice(2, 11)}-${Date.now().toString(36)}`;
}

function isWireMessage<T>(data: unknown, storeId: string): data is EpochWireMessage<T> {
  if (typeof data !== 'object' || data === null) return false;
  const candidate = data as Partial<EpochWireMessage<T>>;
  return (
    candidate.storeId === storeId &&
    typeof candidate.nodeId === 'string' &&
    (candidate.kind === 'synclane:commit' ||
      candidate.kind === 'synclane:hello' ||
      candidate.kind === 'synclane:sync')
  );
}

/**
 * Synchronizes an `@synclane/core` MVCC store across browser tabs, iframes, or Web Workers
 * over `BroadcastChannel` or `MessagePort` with origin-tagged loop prevention, late-join
 * hydration handshake, and cross-context `sourceMfe` blame attribution.
 */
export function attachEpochTransport<T>(
  store: MVCCStore<T>,
  options: AttachEpochTransportOptions,
): EpochTransportHandle {
  const autoCreated = !options.channel;
  const channel: EpochTransportChannel =
    options.channel ??
    (() => {
      if (!options.channelName) {
        throw new Error(
          '[@synclane/mfe/transport] Either `channel` or `channelName` must be provided.',
        );
      }
      if (typeof BroadcastChannel === 'undefined') {
        throw new Error(
          '[@synclane/mfe/transport] BroadcastChannel is unavailable in this environment.',
        );
      }
      return new BroadcastChannel(options.channelName);
    })();

  const nodeId = options.nodeId ?? generateNodeId();
  const remoteSourcePrefix = options.remoteSourcePrefix;
  const requestInitialSync = options.requestInitialSync ?? true;
  const closeOnDispose = options.closeOnDispose ?? autoCreated;

  // Track highest epoch received per remote node to reject stale/reordered packets
  const remoteEpochs = new Map<string, Epoch>();
  let isApplyingRemote = false;

  const formatRemoteSource = (sourceMfe: string): string =>
    remoteSourcePrefix ? `${remoteSourcePrefix}:${sourceMfe}` : sourceMfe;

  const onMessage = (event: MessageEvent<unknown>): void => {
    const msg = event.data;
    if (!isWireMessage<T>(msg, store.id)) return;
    if (msg.nodeId === nodeId) return; // Ignore own echoes

    if (msg.kind === 'synclane:hello') {
      const head = store.getHead();
      // Only reply if we have newer state than the joining peer
      if (head.epoch > msg.localEpoch) {
        const reply: EpochWireMessage<T> = {
          kind: 'synclane:sync',
          storeId: store.id,
          nodeId,
          targetNodeId: msg.nodeId,
          epoch: head.epoch,
          state: head.state,
          meta: head.meta,
        };
        channel.postMessage(reply);
      }
      return;
    }

    if (msg.kind === 'synclane:sync' && msg.targetNodeId !== nodeId) {
      return;
    }

    const lastSeen = remoteEpochs.get(msg.nodeId) ?? -1;
    if (msg.epoch <= lastSeen) {
      return;
    }
    remoteEpochs.set(msg.nodeId, msg.epoch);

    isApplyingRemote = true;
    try {
      store.commit(() => msg.state, {
        sourceMfe: formatRemoteSource(msg.meta.sourceMfe),
        lane: msg.meta.lane,
        reason: msg.meta.reason ?? `remote:${msg.kind}`,
      });
    } finally {
      isApplyingRemote = false;
    }
  };

  channel.addEventListener('message', onMessage);
  channel.start?.();

  const unsubStore = store.subscribe((record) => {
    if (isApplyingRemote) return;
    const payload: EpochWireMessage<T> = {
      kind: 'synclane:commit',
      storeId: store.id,
      nodeId,
      epoch: record.epoch,
      state: record.state,
      meta: record.meta,
    };
    channel.postMessage(payload);
  });

  if (requestInitialSync) {
    const hello: EpochWireMessage<T> = {
      kind: 'synclane:hello',
      storeId: store.id,
      nodeId,
      localEpoch: store.getHead().epoch,
    };
    channel.postMessage(hello);
  }

  const dispose: Unsubscribe = () => {
    unsubStore();
    channel.removeEventListener('message', onMessage);
    if (closeOnDispose) {
      channel.close?.();
    }
  };

  return { nodeId, dispose };
}
