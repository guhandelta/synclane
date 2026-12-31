export interface StableSnapshotOptions<TResult> {
  /**
   * Optional equality check between the previous and newly computed selector results.
   * Defaults to `Object.is`.
   */
  equals?: (prev: TResult, next: TResult) => boolean;
}

export interface StableSnapshotReader<TResult> {
  (): TResult;
  /**
   * Marks the leaf cache stale so the next read re-evaluates the selector while still
   * preserving the previous object reference if `equals(prev, next)` returns `true`.
   */
  invalidate(): void;
}

interface TrackedRead {
  readonly path: readonly PropertyKey[];
  readonly value: unknown;
}

function isPlainTrackable(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolvePath(root: unknown, path: readonly PropertyKey[]): { ok: boolean; value: unknown } {
  let current: unknown = root;
  for (let i = 0; i < path.length; i++) {
    if (current === null || current === undefined) {
      return { ok: false, value: undefined };
    }
    const key = path[i]!;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return { ok: true, value: current };
}

/**
 * Shallow equality check for primitives, plain objects, and arrays using `Object.is`
 * on entries. Useful as the default `equals` for derived object/array selectors.
 */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }

  const aIsArray = Array.isArray(a);
  const bIsArray = Array.isArray(b);
  if (aIsArray !== bIsArray) return false;

  if (aIsArray && bIsArray) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  const protoA = Object.getPrototypeOf(a);
  const protoB = Object.getPrototypeOf(b);
  if (protoA !== protoB || (protoA !== Object.prototype && protoA !== null)) {
    return false;
  }

  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;

  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]!;
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Wraps a `getState` + `selector` pair with zero-dependency Proxy leaf tracking so
 * derived objects and arrays preserve `Object.is` referential stability whenever
 * accessed state leaves are unchanged—preventing React's `getSnapshot` caching errors.
 */
export function createStableSnapshot<TState, TResult>(
  getState: () => TState,
  selector: (state: TState) => TResult,
  options?: StableSnapshotOptions<TResult>,
): StableSnapshotReader<TResult> {
  const equals = options?.equals ?? Object.is;

  let hasCache = false;
  let invalidated = false;
  let lastRoot: TState | undefined;
  let lastResult: TResult | undefined;
  let trackedReads: TrackedRead[] = [];

  const isStillValid = (nextRoot: TState): boolean => {
    if (!hasCache || invalidated) return false;
    if (Object.is(lastRoot, nextRoot)) return true;
    if (trackedReads.length === 0) return false;

    for (let i = 0; i < trackedReads.length; i++) {
      const read = trackedReads[i]!;
      const resolved = resolvePath(nextRoot, read.path);
      if (!resolved.ok || !Object.is(resolved.value, read.value)) {
        return false;
      }
    }
    return true;
  };

  const evaluate = (root: TState): TResult => {
    const reads: TrackedRead[] = [];
    invalidated = false;

    if (!isPlainTrackable(root)) {
      const nextResult = selector(root);
      const result =
        hasCache && equals(lastResult as TResult, nextResult)
          ? (lastResult as TResult)
          : nextResult;
      hasCache = true;
      lastRoot = root;
      lastResult = result;
      trackedReads = [];
      return result;
    }

    const leafTracker = new Map<string, TrackedRead>();
    const branchPaths = new Set<string>();

    const pathKey = (path: readonly PropertyKey[]): string =>
      path.map((k) => (typeof k === 'symbol' ? k.toString() : String(k))).join('\u0000');

    const wrap = <TObj extends Record<PropertyKey, unknown>>(
      target: TObj,
      path: readonly PropertyKey[],
    ): TObj => {
      return new Proxy(target, {
        get(obj, prop, receiver) {
          const rawValue = Reflect.get(obj, prop, receiver);

          if (typeof rawValue === 'function' && !Object.prototype.hasOwnProperty.call(obj, prop)) {
            const parentKey = pathKey(path);
            leafTracker.set(parentKey, { path, value: obj });
            return rawValue.bind(obj);
          }

          const nextPath = [...path, prop];
          const nextKey = pathKey(nextPath);

          if (path.length > 0) {
            branchPaths.add(pathKey(path));
          }

          if (isPlainTrackable(rawValue)) {
            leafTracker.set(nextKey, { path: nextPath, value: rawValue });
            return wrap(rawValue, nextPath);
          }

          leafTracker.set(nextKey, { path: nextPath, value: rawValue });
          return rawValue;
        },
        ownKeys(obj) {
          const parentKey = pathKey(path);
          leafTracker.set(parentKey, { path, value: obj });
          return Reflect.ownKeys(obj);
        },
      });
    };

    const proxiedRoot = wrap(root, []) as TState;
    const nextResult = selector(proxiedRoot);

    for (const [key, read] of leafTracker) {
      if (!branchPaths.has(key) || !isPlainTrackable(read.value)) {
        reads.push(read);
      }
    }

    const result =
      hasCache && equals(lastResult as TResult, nextResult)
        ? (lastResult as TResult)
        : nextResult;

    hasCache = true;
    lastRoot = root;
    lastResult = result;
    trackedReads = reads;

    return result;
  };

  const reader = ((): TResult => {
    const currentRoot = getState();
    if (isStillValid(currentRoot)) {
      lastRoot = currentRoot;
      return lastResult as TResult;
    }
    return evaluate(currentRoot);
  }) as StableSnapshotReader<TResult>;

  reader.invalidate = () => {
    invalidated = true;
  };

  return reader;
}
