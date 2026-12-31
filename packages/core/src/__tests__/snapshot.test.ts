import { describe, expect, it, vi } from 'vitest';
import { createStableSnapshot } from '../snapshot.js';

describe('createStableSnapshot', () => {
  it('preserves Object.is reference when unrelated state branches mutate', () => {
    let state = {
      user: { name: 'Ada', age: 36 },
      theme: 'light',
      cart: { items: ['a', 'b'] },
    };

    const selector = vi.fn((s: typeof state) => ({
      displayName: s.user.name,
      itemCount: s.cart.items.length,
    }));

    const getSnapshot = createStableSnapshot(() => state, selector);

    const snap1 = getSnapshot();
    expect(snap1).toEqual({ displayName: 'Ada', itemCount: 2 });
    expect(selector).toHaveBeenCalledTimes(1);

    // Mutate an unrelated key (theme) + replace root reference
    state = { ...state, theme: 'dark' };
    const snap2 = getSnapshot();

    expect(Object.is(snap1, snap2)).toBe(true);
    expect(selector).toHaveBeenCalledTimes(1);

    // Mutate an unrelated sibling inside user (age)
    state = { ...state, user: { ...state.user, age: 37 } };
    const snap3 = getSnapshot();

    expect(Object.is(snap1, snap3)).toBe(true);
    expect(selector).toHaveBeenCalledTimes(1);

    // Mutate a tracked leaf (user.name) -> recomputes cleanly
    state = { ...state, user: { ...state.user, name: 'Grace' } };
    const snap4 = getSnapshot();

    expect(Object.is(snap1, snap4)).toBe(false);
    expect(snap4).toEqual({ displayName: 'Grace', itemCount: 2 });
    expect(selector).toHaveBeenCalledTimes(2);
  });

  it('invalidates cleanly when array methods like filter/map are used on tracked arrays', () => {
    let state = {
      todos: [
        { id: 1, done: true },
        { id: 2, done: false },
      ],
      sidebarOpen: false,
    };

    const getSnapshot = createStableSnapshot(
      () => state,
      (s) => s.todos.filter((t) => !t.done).map((t) => t.id),
    );

    const r1 = getSnapshot();
    expect(r1).toEqual([2]);

    // Unrelated update -> cached array reference returned
    state = { ...state, sidebarOpen: true };
    const r2 = getSnapshot();
    expect(Object.is(r1, r2)).toBe(true);

    // Tracked array replaced -> recomputes
    state = {
      ...state,
      todos: [
        { id: 1, done: true },
        { id: 2, done: true },
      ],
    };
    const r3 = getSnapshot();
    expect(r3).toEqual([]);
    expect(Object.is(r1, r3)).toBe(false);
  });
});
