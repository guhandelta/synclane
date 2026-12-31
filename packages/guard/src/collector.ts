import { getSyncLaneBus } from '@synclane/core';
import type { Epoch, SyncLaneBus, TelemetryEvent, Unsubscribe } from '@synclane/core';

export type GuardFindingType =
  | 'sync_fallback'
  | 'fresh_snapshot_ref'
  | 'unstable_subscribe'
  | 'evicted_read'
  | 'pin_expired';

export interface GuardFinding {
  readonly id: string;
  readonly type: GuardFindingType;
  readonly timestamp: number;
  readonly message: string;
  readonly storeId?: string;
  readonly epoch?: Epoch;
  readonly sourceMfe?: string;
  readonly reason?: string;
  readonly callSite?: string;
}

export interface GuardSummary {
  readonly totalCommits: number;
  readonly syncFallbacks: number;
  readonly freshSnapshotRefs: number;
  readonly unstableSubscribes: number;
  readonly evictedReads: number;
  readonly expiredPins: number;
}

export interface GuardCollectorOptions {
  /** Optional custom bus instance (defaults to `getSyncLaneBus()`). */
  bus?: SyncLaneBus;
  /** Maximum number of findings retained in memory. Defaults to 200. */
  maxFindings?: number;
}

export interface GuardCollector {
  /** Records a custom or instrumented runtime finding. */
  record(finding: Omit<GuardFinding, 'id' | 'timestamp'> & { timestamp?: number }): GuardFinding;
  /** Marks a transition window active/inactive so concurrent mutations can be attributed. */
  markTransition(active: boolean): void;
  /** Returns whether a tracked transition window is currently active. */
  isTransitionActive(): boolean;
  /** Returns the most recent commit telemetry event for cross-MFE blame attribution. */
  getLastCommit(): Extract<TelemetryEvent, { type: 'commit' }> | null;
  /** Returns all recorded findings (oldest to newest). */
  getFindings(type?: GuardFindingType): readonly GuardFinding[];
  /** Returns aggregate de-optimization counts. */
  getSummary(): GuardSummary;
  /** Subscribes to new findings or summary updates. */
  subscribe(listener: (finding: GuardFinding | null, summary: GuardSummary) => void): Unsubscribe;
  /** Clears recorded findings and resets counters. */
  clear(): void;
  /** Detaches from the SyncLane bus telemetry stream. */
  dispose: Unsubscribe;
}

let seq = 0;

/**
 * Attaches to a `SyncLaneBus` telemetry stream and collects concurrent store
 * de-optimization findings with cross-MFE blame traces (`sourceMfe + epoch`).
 */
export function createGuardCollector(options?: GuardCollectorOptions): GuardCollector {
  const bus = options?.bus ?? getSyncLaneBus();
  const maxFindings = options?.maxFindings ?? 200;

  const findings: GuardFinding[] = [];
  const listeners = new Set<(finding: GuardFinding | null, summary: GuardSummary) => void>();

  let totalCommits = 0;
  let activeTransitions = 0;
  let lastCommit: Extract<TelemetryEvent, { type: 'commit' }> | null = null;

  const counts = {
    syncFallbacks: 0,
    freshSnapshotRefs: 0,
    unstableSubscribes: 0,
    evictedReads: 0,
    expiredPins: 0,
  };

  const getSummary = (): GuardSummary => ({
    totalCommits,
    ...counts,
  });

  const notify = (finding: GuardFinding | null): void => {
    const summary = getSummary();
    for (const listener of listeners) {
      listener(finding, summary);
    }
  };

  const record: GuardCollector['record'] = (input) => {
    const finding: GuardFinding = {
      id: `gf-${++seq}`,
      timestamp: input.timestamp ?? Date.now(),
      type: input.type,
      message: input.message,
      ...(input.storeId !== undefined ? { storeId: input.storeId } : {}),
      ...(input.epoch !== undefined ? { epoch: input.epoch } : {}),
      ...(input.sourceMfe !== undefined ? { sourceMfe: input.sourceMfe } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.callSite !== undefined ? { callSite: input.callSite } : {}),
    };

    findings.push(finding);
    if (findings.length > maxFindings) {
      findings.shift();
    }

    switch (finding.type) {
      case 'sync_fallback':
        counts.syncFallbacks++;
        break;
      case 'fresh_snapshot_ref':
        counts.freshSnapshotRefs++;
        break;
      case 'unstable_subscribe':
        counts.unstableSubscribes++;
        break;
      case 'evicted_read':
        counts.evictedReads++;
        break;
      case 'pin_expired':
        counts.expiredPins++;
        break;
    }

    notify(finding);
    return finding;
  };

  const unsubTelemetry = bus.attachTelemetry((event) => {
    if (event.type === 'commit') {
      totalCommits++;
      lastCommit = event;

      if (activeTransitions > 0 && event.meta.lane === 'urgent') {
        record({
          type: 'sync_fallback',
          storeId: event.storeId,
          epoch: event.epoch,
          sourceMfe: event.meta.sourceMfe,
          reason: event.meta.reason,
          message: `Urgent commit on "${event.storeId}"@T${event.epoch} from MFE "${event.meta.sourceMfe}" landed during an active transition.`,
        });
      } else {
        notify(null);
      }
      return;
    }

    if (event.type === 'epoch_evicted_read') {
      record({
        type: 'evicted_read',
        storeId: event.storeId,
        epoch: event.requestedEpoch,
        message: `Requested evicted epoch T${event.requestedEpoch} on "${event.storeId}" (fell back to T${event.fallbackEpoch}).`,
      });
      return;
    }

    if (event.type === 'pin_expired') {
      record({
        type: 'pin_expired',
        storeId: event.storeId,
        epoch: event.epoch,
        message: `Lease pin on "${event.storeId}"@T${event.epoch} expired after ${event.leaseAgeMs}ms.`,
      });
    }
  });

  const markTransition = (active: boolean): void => {
    activeTransitions = Math.max(0, activeTransitions + (active ? 1 : -1));
  };

  const isTransitionActive = (): boolean => activeTransitions > 0;

  const getLastCommit = () => lastCommit;

  const getFindings = (type?: GuardFindingType): readonly GuardFinding[] => {
    if (!type) return findings.slice();
    return findings.filter((f) => f.type === type);
  };

  const subscribe: GuardCollector['subscribe'] = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const clear = (): void => {
    findings.length = 0;
    totalCommits = 0;
    counts.syncFallbacks = 0;
    counts.freshSnapshotRefs = 0;
    counts.unstableSubscribes = 0;
    counts.evictedReads = 0;
    counts.expiredPins = 0;
    notify(null);
  };

  const dispose: Unsubscribe = () => {
    unsubTelemetry();
    listeners.clear();
  };

  return {
    record,
    markTransition,
    isTransitionActive,
    getLastCommit,
    getFindings,
    getSummary,
    subscribe,
    clear,
    dispose,
  };
}
