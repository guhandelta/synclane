import type { CommitMetaInput, Epoch, MVCCStore, SnapshotRecord } from '@synclane/core';

/**
 * Declares ownership and optional runtime validation for a single top-level slice
 * of a shared monorepo MVCC store.
 */
export interface SliceContract<TState extends Record<string, unknown>, K extends keyof TState> {
  readonly slice: K;
  /** One or more MFE identifiers authorized to mutate this slice. */
  readonly owners: readonly string[];
  /** Optional runtime validator (e.g. Zod/Valibot/custom predicate) run before commit. */
  readonly validate?: (nextValue: TState[K]) => boolean | string;
}

export type SliceContractMap<TState extends Record<string, unknown>> = {
  readonly [K in keyof TState]?: SliceContract<TState, K>;
};

export type ContractEnforcementMode = 'throw' | 'warn';

export class SliceOwnershipError extends Error {
  readonly mfeId: string;
  readonly storeId: string;
  readonly slice: string;
  readonly allowedOwners: readonly string[];

  constructor(
    mfeId: string,
    storeId: string,
    slice: string,
    allowedOwners: readonly string[],
  ) {
    super(
      `[@synclane/mfe/contracts] MFE "${mfeId}" is not authorized to mutate slice "${slice}" on store "${storeId}". Allowed owners: [${allowedOwners.join(', ')}].`,
    );
    this.name = 'SliceOwnershipError';
    this.mfeId = mfeId;
    this.storeId = storeId;
    this.slice = slice;
    this.allowedOwners = allowedOwners;
  }
}

export class SliceValidationError extends Error {
  readonly mfeId: string;
  readonly storeId: string;
  readonly slice: string;

  constructor(mfeId: string, storeId: string, slice: string, reason: string) {
    super(
      `[@synclane/mfe/contracts] Validation failed for slice "${slice}" on store "${storeId}" from MFE "${mfeId}": ${reason}`,
    );
    this.name = 'SliceValidationError';
    this.mfeId = mfeId;
    this.storeId = storeId;
    this.slice = slice;
  }
}

/**
 * Identity helper providing strong TypeScript inference when defining shared
 * monorepo slice contracts in a `packages/contracts` workspace.
 */
export function defineSliceContract<
  TState extends Record<string, unknown>,
  K extends keyof TState,
>(contract: SliceContract<TState, K>): SliceContract<TState, K> {
  return contract;
}

export interface ScopedMfeClientOptions<TState extends Record<string, unknown>> {
  /** Identity of the calling microfrontend (automatically stamped as `sourceMfe`). */
  readonly mfeId: string;
  /** Slice ownership & validation rules for this store. */
  readonly contracts: SliceContractMap<TState>;
  /** Enforcement mode on unauthorized mutations. Defaults to `'throw'`. */
  readonly mode?: ContractEnforcementMode;
  /** Optional custom warning logger when `mode === 'warn'`. Defaults to `console.warn`. */
  readonly onWarn?: (message: string) => void;
}

export interface ScopedMfeClient<TState extends Record<string, unknown>> {
  readonly mfeId: string;
  readonly store: MVCCStore<TState>;
  /** Reads the full or projected `HEAD` state. */
  read<TSelected = TState>(selector?: (state: TState) => TSelected): TSelected;
  /** Reads a versioned Schema Lens at an optional epoch. */
  readLens<TView>(version: string, epoch?: Epoch): TView;
  /** Checks whether this MFE is authorized to mutate `slice`. */
  canMutate<K extends keyof TState>(slice: K): boolean;
  /**
   * Updates a single top-level slice with runtime ownership & schema enforcement,
   * automatically stamping `sourceMfe: mfeId` on the MVCC commit metadata.
   */
  updateSlice<K extends keyof TState>(
    slice: K,
    updater: TState[K] | ((prev: TState[K]) => TState[K]),
    meta?: Omit<CommitMetaInput, 'sourceMfe'>,
  ): SnapshotRecord<TState>;
}

/**
 * Creates a contract-enforced MFE client over a shared `MVCCStore`, preventing
 * accidental cross-MFE slice mutations while keeping read access universal.
 */
export function createScopedMfeClient<TState extends Record<string, unknown>>(
  store: MVCCStore<TState>,
  options: ScopedMfeClientOptions<TState>,
): ScopedMfeClient<TState> {
  const { mfeId, contracts, mode = 'throw', onWarn = console.warn } = options;

  const canMutate = <K extends keyof TState>(slice: K): boolean => {
    const contract = contracts[slice];
    if (!contract) return false;
    return contract.owners.includes(mfeId);
  };

  const read = <TSelected = TState>(selector?: (state: TState) => TSelected): TSelected => {
    const state = store.getState();
    return selector ? selector(state) : (state as unknown as TSelected);
  };

  const readLens = <TView>(version: string, epoch?: Epoch): TView => {
    return store.readLens<TView>(version, epoch);
  };

  const updateSlice = <K extends keyof TState>(
    slice: K,
    updater: TState[K] | ((prev: TState[K]) => TState[K]),
    meta?: Omit<CommitMetaInput, 'sourceMfe'>,
  ): SnapshotRecord<TState> => {
    const contract = contracts[slice];
    const sliceName = String(slice);

    if (!contract || !contract.owners.includes(mfeId)) {
      const allowed = contract?.owners ?? [];
      const err = new SliceOwnershipError(mfeId, store.id, sliceName, allowed);
      if (mode === 'throw') {
        throw err;
      }
      onWarn(err.message);
      return store.getHead();
    }

    const prevState = store.getState();
    const prevSlice = prevState[slice];
    const nextSlice =
      typeof updater === 'function'
        ? (updater as (prev: TState[K]) => TState[K])(prevSlice)
        : updater;

    if (contract.validate) {
      const validation = contract.validate(nextSlice);
      if (validation !== true) {
        const reason = typeof validation === 'string' ? validation : 'Validator returned false';
        const err = new SliceValidationError(mfeId, store.id, sliceName, reason);
        if (mode === 'throw') {
          throw err;
        }
        onWarn(err.message);
        return store.getHead();
      }
    }

    if (Object.is(prevSlice, nextSlice)) {
      return store.getHead();
    }

    return store.commit(
      (prev) => ({
        ...prev,
        [slice]: nextSlice,
      }),
      {
        ...meta,
        sourceMfe: mfeId,
        reason: meta?.reason ?? `slice:${sliceName}`,
      },
    );
  };

  return {
    mfeId,
    store,
    read,
    readLens,
    canMutate,
    updateSlice,
  };
}
