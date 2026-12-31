/**
 * Monotonically increasing MVCC version counter for a store.
 * Epoch 0 is the initial state at store creation.
 */
export type Epoch = number;

/**
 * Scheduling lane associated with a commit or subscription.
 */
export type LanePriority = 'urgent' | 'transition' | 'idle';

/**
 * Metadata recorded alongside every MVCC commit for observability and cross-MFE blame traces.
 */
export interface CommitMeta {
  /** Identifier of the microfrontend, package, or subsystem that triggered the commit. */
  readonly sourceMfe: string;
  /** Scheduling priority of the mutation. */
  readonly lane: LanePriority;
  /** Wall-clock timestamp (`Date.now()`) when the commit occurred. */
  readonly timestamp: number;
  /** Optional human-readable action or reason label for devtools. */
  readonly reason?: string;
}

/**
 * Input metadata accepted by `store.commit()`. Missing fields receive sensible defaults.
 */
export interface CommitMetaInput {
  sourceMfe?: string;
  lane?: LanePriority;
  reason?: string;
}

/**
 * An immutable state snapshot paired with its MVCC epoch and commit metadata.
 */
export interface SnapshotRecord<T> {
  readonly epoch: Epoch;
  readonly state: T;
  readonly meta: CommitMeta;
}

/**
 * A versioned, read-only projection over a store's canonical state.
 * Results are WeakMap-memoized per canonical state reference to guarantee `Object.is` stability.
 */
export interface SchemaLens<TState, TView> {
  readonly version: string;
  readonly project: (state: TState) => TView;
}

/**
 * Telemetry events emitted onto the SyncLane bus for devtools, profilers, and CI assertions.
 */
export type TelemetryEvent =
  | {
      readonly type: 'commit';
      readonly storeId: string;
      readonly epoch: Epoch;
      readonly prevEpoch: Epoch;
      readonly meta: CommitMeta;
    }
  | {
      readonly type: 'epoch_evicted_read';
      readonly storeId: string;
      readonly requestedEpoch: Epoch;
      readonly fallbackEpoch: Epoch;
      readonly timestamp: number;
    }
  | {
      readonly type: 'pin_expired';
      readonly storeId: string;
      readonly epoch: Epoch;
      readonly leaseAgeMs: number;
      readonly timestamp: number;
    }
  | {
      readonly type: 'store_registered';
      readonly storeId: string;
      readonly mode: StoreRegistrationMode;
      readonly replaced: boolean;
      readonly timestamp: number;
    };

export type TelemetryListener = (event: TelemetryEvent) => void;

export type StoreListener<T> = (record: SnapshotRecord<T>) => void;

export type StoreRegistrationMode = 'reuse' | 'replace';

export type Unsubscribe = () => void;

/**
 * Configuration options for `createMVCCStore`.
 */
export interface MVCCStoreOptions<T> {
  /** Unique store identifier used for global bus registration and telemetry. */
  id: string;
  /** Initial immutable state (committed at Epoch 0). */
  initialState: T;
  /** Maximum number of unpinned historical epochs retained in the ring buffer. Defaults to 32. */
  maxHistory?: number;
  /**
   * Safety TTL (in ms) before a pinned epoch lease is force-expired during vacuuming
   * to prevent memory leaks from abandoned concurrent renders. Defaults to 15_000.
   */
  maxPinMs?: number;
  /** Default `sourceMfe` tag used when `commit()` is called without `meta.sourceMfe`. */
  defaultSourceMfe?: string;
  /** Optional custom bus instance (useful for SSR isolation or unit tests). */
  bus?: SyncLaneBus;
  /** Whether to automatically register this store on the resolved bus. Defaults to true. */
  autoRegister?: boolean;
  /** Registration conflict strategy when `autoRegister` is true. Defaults to 'reuse'. */
  registrationMode?: StoreRegistrationMode;
  /** Optional custom equality function for no-op commit detection. Defaults to `Object.is`. */
  equals?: (prev: T, next: T) => boolean;
  /** Optional custom clock function (primarily for deterministic testing). Defaults to `Date.now`. */
  now?: () => number;
}

/**
 * Multi-Version Concurrency Control (MVCC) store interface.
 */
export interface MVCCStore<T> {
  readonly id: string;

  /** Returns the latest committed snapshot record (`HEAD`). */
  getHead(): SnapshotRecord<T>;

  /** Returns the latest committed state value (`HEAD.state`). */
  getState(): T;

  /**
   * Reads a snapshot at a specific `Epoch`.
   * If the epoch was evicted from the ring buffer, emits `epoch_evicted_read`
   * and safely falls back to `HEAD`.
   */
  getSnapshotAt(epoch: Epoch): SnapshotRecord<T>;

  /**
   * Checks whether a given `Epoch` is still retained in the ring buffer.
   */
  hasEpoch(epoch: Epoch): boolean;

  /**
   * Commits a new state snapshot, incrementing the epoch counter if the state changed.
   * No-op commits (where `equals(prev, next)` is true) return the current `HEAD` without
   * incrementing the epoch or notifying subscribers.
   */
  commit(updater: T | ((prev: T) => T), meta?: CommitMetaInput): SnapshotRecord<T>;

  /**
   * Places a reference-counted lease pin on `epoch` so the ring buffer vacuum will not
   * evict it while a concurrent transition or suspended render is active.
   * Returns an idempotent `unpin` function.
   */
  pinEpoch(epoch: Epoch): Unsubscribe;

  /** Returns the number of active lease pins on a given epoch (or total across all epochs if omitted). */
  getPinCount(epoch?: Epoch): number;

  /** Subscribes to new commits. Returns an unsubscribe callback. */
  subscribe(listener: StoreListener<T>): Unsubscribe;

  /** Registers a versioned Schema Lens on this store. */
  registerLens<TView>(lens: SchemaLens<T, TView>): void;

  /**
   * Reads a WeakMap-memoized projection for the given lens version at `epoch` (defaults to `HEAD`).
   * Preserves `Object.is` referential stability for identical canonical state references.
   */
  readLens<TView>(version: string, epoch?: Epoch): TView;

  /** Returns an ordered array (oldest to newest) of all snapshots currently retained in the ring buffer. */
  getHistory(): readonly SnapshotRecord<T>[];
}

/**
 * Cross-MFE store registry and telemetry bus.
 */
export interface SyncLaneBus {
  readonly version: string;

  /**
   * Registers a store by `store.id`.
   * - `'reuse'`: returns the already-registered store if one exists (idempotent across MFE bundles).
   * - `'replace'`: overwrites any existing store with the new instance.
   */
  register<T>(store: MVCCStore<T>, mode?: StoreRegistrationMode): MVCCStore<T>;

  /** Retrieves a registered store by ID, or `undefined` if not yet mounted. */
  get<T = unknown>(storeId: string): MVCCStore<T> | undefined;

  /** Lists all currently registered store IDs. */
  listStores(): readonly string[];

  /**
   * Handles out-of-order MFE mounting: invokes `callback` immediately if `storeId` is
   * already registered, or as soon as another MFE registers it. Returns an unsubscribe handle.
   */
  onStoreAvailable<T = unknown>(
    storeId: string,
    callback: (store: MVCCStore<T>) => void,
  ): Unsubscribe;

  /** Attaches a telemetry listener (used by `@synclane/guard` and devtools). */
  attachTelemetry(listener: TelemetryListener): Unsubscribe;

  /** Emits a telemetry event to all attached listeners. */
  emitTelemetry(event: TelemetryEvent): void;
}
