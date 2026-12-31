import type { SyncLaneBus, Unsubscribe } from '@synclane/core';
import { createGuardCollector } from './collector.js';
import type { GuardCollector, GuardFinding } from './collector.js';

export class SyncLaneAssertionError extends Error {
  readonly findings: readonly GuardFinding[];

  constructor(message: string, findings: readonly GuardFinding[]) {
    super(message);
    this.name = 'SyncLaneAssertionError';
    this.findings = findings;
  }
}

function formatFindings(findings: readonly GuardFinding[]): string {
  return findings
    .map((f, idx) => {
      const blame = [
        f.sourceMfe ? `mfe=${f.sourceMfe}` : null,
        f.storeId ? `store=${f.storeId}${f.epoch !== undefined ? `@T${f.epoch}` : ''}` : null,
        f.reason ? `reason=${f.reason}` : null,
        f.callSite ? `at=${f.callSite}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      return `  ${idx + 1}. [${f.type}] ${f.message}${blame ? ` (${blame})` : ''}`;
    })
    .join('\n');
}

export interface GuardTestSession {
  readonly collector: GuardCollector;
  /** Fails if any mid-transition sync fallbacks were detected. */
  expectNoSyncFallbacks(): void;
  /** Fails if any `getSnapshot()` returned a fresh non-cached object reference. */
  expectNoFreshSnapshots(): void;
  /** Fails if any reader requested an already-evicted MVCC epoch. */
  expectNoEvictedReads(): void;
  /** Fails if any concurrent de-optimization finding of any kind was recorded. */
  expectClean(): void;
  /** Detaches the session collector from the bus. */
  readonly dispose: Unsubscribe;
}

/**
 * Creates a CI/test assertion session for Vitest or Playwright suites to enforce
 * zero sync fallbacks, zero fresh-reference `getSnapshot` bugs, and zero evicted reads.
 */
export function createGuardSession(bus?: SyncLaneBus): GuardTestSession {
  const collector = createGuardCollector({ bus });

  const expectNoSyncFallbacks = (): void => {
    const hits = collector.getFindings('sync_fallback');
    if (hits.length > 0) {
      throw new SyncLaneAssertionError(
        `Expected 0 sync fallbacks, but detected ${hits.length}:\n${formatFindings(hits)}`,
        hits,
      );
    }
  };

  const expectNoFreshSnapshots = (): void => {
    const hits = collector.getFindings('fresh_snapshot_ref');
    if (hits.length > 0) {
      throw new SyncLaneAssertionError(
        `Expected 0 fresh-reference getSnapshot errors, but detected ${hits.length}:\n${formatFindings(hits)}`,
        hits,
      );
    }
  };

  const expectNoEvictedReads = (): void => {
    const hits = collector.getFindings('evicted_read');
    if (hits.length > 0) {
      throw new SyncLaneAssertionError(
        `Expected 0 evicted epoch reads, but detected ${hits.length}:\n${formatFindings(hits)}`,
        hits,
      );
    }
  };

  const expectClean = (): void => {
    const all = collector.getFindings();
    if (all.length > 0) {
      throw new SyncLaneAssertionError(
        `Expected 0 SyncLane Guard findings, but detected ${all.length}:\n${formatFindings(all)}`,
        all,
      );
    }
  };

  return {
    collector,
    expectNoSyncFallbacks,
    expectNoFreshSnapshots,
    expectNoEvictedReads,
    expectClean,
    dispose: collector.dispose,
  };
}
