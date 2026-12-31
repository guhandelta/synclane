import { createMVCCStore } from '@synclane/core';
import type { CommitMetaInput, MVCCStore, MVCCStoreOptions, Unsubscribe } from '@synclane/core';

/**
 * Structural subset of a Redux / Redux Toolkit store.
 * Avoids requiring `redux` as a hard runtime dependency of `@synclane/react`.
 */
export interface ReduxStoreLike<TState, TAction = { type: string }> {
  getState: () => TState;
  dispatch: (action: TAction) => TAction;
  subscribe: (listener: () => void) => () => void;
}

export interface WrapReduxOptions<TState>
  extends Omit<MVCCStoreOptions<TState>, 'initialState'> {
  /**
   * `sourceMfe` tag attributed to direct `reduxStore.dispatch()` calls that bypass
   * `dispatchInLane()`. Defaults to `'redux-external'`.
   */
  externalSourceMfe?: string;
}

export interface WrappedReduxStore<TState, TAction = { type: string }> {
  /** MVCC store populated automatically on every Redux state transition. */
  readonly store: MVCCStore<TState>;
  /**
   * Dispatches an action onto the underlying Redux store while tagging the resulting
   * MVCC commit with explicit `sourceMfe`, `lane`, and `reason` metadata.
   */
  readonly dispatchInLane: (action: TAction, meta?: CommitMetaInput) => TAction;
  /** Detaches the Redux subscription cleanly. */
  readonly dispose: Unsubscribe;
}

/**
 * Wraps an existing Redux / Redux Toolkit store in an MVCC ring buffer so concurrent
 * React consumers can read pinned epochs and trace cross-MFE dispatches via telemetry.
 */
export function wrapRedux<TState, TAction extends { type: string } = { type: string }>(
  reduxStore: ReduxStoreLike<TState, TAction>,
  options: WrapReduxOptions<TState>,
): WrappedReduxStore<TState, TAction> {
  const { externalSourceMfe = 'redux-external', ...mvccOptions } = options;

  const store = createMVCCStore<TState>({
    ...mvccOptions,
    initialState: reduxStore.getState(),
  });

  let pendingMeta: CommitMetaInput | null = null;

  const unsubRedux = reduxStore.subscribe(() => {
    const nextState = reduxStore.getState();
    const meta = pendingMeta ?? {
      sourceMfe: externalSourceMfe,
      lane: 'urgent' as const,
      reason: 'redux:dispatch',
    };
    store.commit(() => nextState, meta);
  });

  const dispatchInLane = (action: TAction, meta?: CommitMetaInput): TAction => {
    pendingMeta = {
      sourceMfe: meta?.sourceMfe ?? mvccOptions.defaultSourceMfe ?? 'redux',
      lane: meta?.lane ?? 'transition',
      reason: meta?.reason ?? `redux:${action.type}`,
    };
    try {
      return reduxStore.dispatch(action);
    } finally {
      pendingMeta = null;
    }
  };

  return {
    store,
    dispatchInLane,
    dispose: unsubRedux,
  };
}
