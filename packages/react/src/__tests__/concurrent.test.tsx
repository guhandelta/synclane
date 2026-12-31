import { createMVCCStore, createSyncLaneBus } from '@synclane/core';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Suspense, use } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncLaneBoundary, useSyncTransition } from '../context.js';
import { useConcurrent, useHead, useLens } from '../hooks.js';

afterEach(() => {
  cleanup();
});

describe('@synclane/react hooks & concurrent transitions', () => {
  it('useHead prevents getSnapshot caching errors with inline derived object selectors', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'head-stable',
      initialState: { user: { name: 'Ada' }, theme: 'light' },
      bus,
    });

    const renderSpy = vi.fn();

    function Profile() {
      // Inline object literal selector that would normally trigger getSnapshot caching errors
      const derived = useHead(store, (s) => ({ label: `User: ${s.user.name}` }));
      renderSpy(derived);
      return <div data-testid="profile">{derived.label}</div>;
    }

    render(<Profile />);
    expect(screen.getByTestId('profile').textContent).toBe('User: Ada');
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // Mutating an unrelated key (theme) must NOT re-render Profile
    act(() => {
      store.commit((s) => ({ ...s, theme: 'dark' }));
    });
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // Mutating the tracked leaf (user.name) re-renders cleanly
    act(() => {
      store.commit((s) => ({ ...s, user: { name: 'Grace' } }));
    });
    expect(screen.getByTestId('profile').textContent).toBe('User: Grace');
    expect(renderSpy).toHaveBeenCalledTimes(2);
  });

  it('useConcurrent keeps existing UI visible instead of flashing Suspense fallback on store mutation', async () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'suspense-store',
      initialState: { page: 1 },
      bus,
    });

    let resolvePage2!: (value: string) => void;
    const pagePromises: Record<number, Promise<string>> = {
      1: Promise.resolve('Content for Page 1'),
      2: new Promise<string>((resolve) => {
        resolvePage2 = resolve;
      }),
    };

    function AsyncPage() {
      const page = useConcurrent(store, (s) => s.page);
      const text = use(pagePromises[page]!);
      return <div data-testid="page-content">{text}</div>;
    }

    await act(async () => {
      render(
        <Suspense fallback={<div data-testid="fallback">Loading...</div>}>
          <AsyncPage />
        </Suspense>,
      );
    });

    expect(screen.getByTestId('page-content').textContent).toBe('Content for Page 1');
    expect(screen.queryByTestId('fallback')).toBeNull();

    // Mutate external store to page 2 (whose promise is still pending).
    // Because useConcurrent schedules updates in a transition, existing UI stays mounted
    // instead of being replaced by the Suspense fallback.
    await act(async () => {
      store.commit({ page: 2 }, { sourceMfe: 'nav-mfe', lane: 'transition' });
    });

    expect(screen.queryByTestId('fallback')).toBeNull();
    expect(screen.getByTestId('page-content').textContent).toBe('Content for Page 1');

    // Once the promise resolves, the new page commits seamlessly
    await act(async () => {
      resolvePage2('Content for Page 2');
    });

    expect(screen.getByTestId('page-content').textContent).toBe('Content for Page 2');
  });

  it('SyncLaneBoundary coordinates epoch pinning across siblings and releases pins after commit', async () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'boundary-store',
      initialState: { version: 'T0', count: 0 },
      maxHistory: 4,
      bus,
    });

    let triggerTransition!: (fn?: () => void) => void;

    function Sibling({ testId }: { testId: string }) {
      const state = useConcurrent(store);
      return <div data-testid={testId}>{`${state.version}:${state.count}`}</div>;
    }

    function Controller() {
      const [, runTransition] = useSyncTransition();
      triggerTransition = runTransition;
      return null;
    }

    render(
      <SyncLaneBoundary store={store}>
        <Controller />
        <Sibling testId="sib-a" />
        <Sibling testId="sib-b" />
      </SyncLaneBoundary>,
    );

    expect(screen.getByTestId('sib-a').textContent).toBe('T0:0');
    expect(screen.getByTestId('sib-b').textContent).toBe('T0:0');

    // Start a coordinated transition while another MFE mutates the store mid-flight
    await act(async () => {
      triggerTransition(() => {
        store.commit({ version: 'T1', count: 1 }, { sourceMfe: 'other-mfe' });
      });
    });

    // After commit, both siblings reconcile cleanly to HEAD and zero lease pins leak
    expect(screen.getByTestId('sib-a').textContent).toBe('T1:1');
    expect(screen.getByTestId('sib-b').textContent).toBe('T1:1');
    expect(store.getPinCount()).toBe(0);
  });

  it('useLens reads WeakMap-memoized Schema Lenses on both transition and urgent lanes', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'lens-store',
      initialState: { first: 'Alan', last: 'Turing' },
      bus,
    });

    store.registerLens({
      version: 'v1',
      project: (s) => ({ fullName: `${s.first} ${s.last}` }),
    });

    function LensConsumer() {
      const urgent = useLens<{ first: string; last: string }, { fullName: string }>(
        store,
        'v1',
        { lane: 'urgent' },
      );
      const concurrent = useLens<{ first: string; last: string }, { fullName: string }>(
        store,
        'v1',
        { lane: 'transition' },
      );
      return (
        <div>
          <span data-testid="urgent">{urgent.fullName}</span>
          <span data-testid="concurrent">{concurrent.fullName}</span>
        </div>
      );
    }

    render(<LensConsumer />);
    expect(screen.getByTestId('urgent').textContent).toBe('Alan Turing');
    expect(screen.getByTestId('concurrent').textContent).toBe('Alan Turing');

    act(() => {
      store.commit({ first: 'Katherine', last: 'Johnson' });
    });

    expect(screen.getByTestId('urgent').textContent).toBe('Katherine Johnson');
    expect(screen.getByTestId('concurrent').textContent).toBe('Katherine Johnson');
  });

  it('updates immediately when a prop captured by an inline selector changes', () => {
    const bus = createSyncLaneBus();
    const store = createMVCCStore({
      id: 'prop-selector-store',
      initialState: {
        users: {
          u1: { name: 'Ada' },
          u2: { name: 'Grace' },
        } as Record<string, { name: string }>,
        theme: 'light',
      },
      bus,
    });

    function UserCard({ userId }: { userId: string }) {
      const headUser = useHead(store, (s) => ({ name: s.users[userId]?.name ?? '' }));
      const concUser = useConcurrent(store, (s) => ({ name: s.users[userId]?.name ?? '' }));
      return (
        <div>
          <span data-testid="head-user">{headUser.name}</span>
          <span data-testid="conc-user">{concUser.name}</span>
        </div>
      );
    }

    const { rerender } = render(<UserCard userId="u1" />);
    expect(screen.getByTestId('head-user').textContent).toBe('Ada');
    expect(screen.getByTestId('conc-user').textContent).toBe('Ada');

    // Change prop while store state is unchanged -> must NOT return stale 'Ada'
    rerender(<UserCard userId="u2" />);
    expect(screen.getByTestId('head-user').textContent).toBe('Grace');
    expect(screen.getByTestId('conc-user').textContent).toBe('Grace');
  });
});
