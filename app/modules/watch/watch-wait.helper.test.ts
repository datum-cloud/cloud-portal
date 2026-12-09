import { waitForWatch } from './watch-wait.helper';
import type { WatchEvent, WatchOptions } from './watch.types';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Subscriber = (event: WatchEvent) => void;
const subscribed: Array<{ options: WatchOptions; callback: Subscriber }> = [];

vi.mock('@/modules/watch/watch.manager', () => ({
  watchManager: {
    subscribe: (options: WatchOptions, callback: Subscriber) => {
      subscribed.push({ options, callback });
      return () => {};
    },
  },
}));

const PROXY = {
  resourceType: 'apis/networking.datumapis.com/v1alpha/httpproxies',
  projectId: 'p1',
  namespace: 'default',
  name: 'edge',
};

afterEach(() => {
  subscribed.length = 0;
  vi.unstubAllGlobals();
});

describe('waitForWatch', () => {
  it('asks the manager to catch it up when it joins a running channel', () => {
    waitForWatch({ ...PROXY, onEvent: () => 'continue' });

    expect(subscribed[0].options.catchUpOnJoin).toBe(true);
  });

  // The object turned Ready before the waiter subscribed, so no event will
  // say so again. The catch-up resync makes it read the current state.
  it('resolves from the current state when a resync arrives', async () => {
    const ready = { metadata: { name: 'edge' }, status: 'Ready' };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ items: [ready] }), { status: 200 }))
      )
    );
    const { promise } = waitForWatch({
      ...PROXY,
      onEvent: (event) =>
        (event.object as { status?: string }).status === 'Ready' ? 'resolve' : 'continue',
    });

    subscribed[0].callback({ type: 'RESYNC', object: { reason: 'joined' } });

    await expect(promise).resolves.toEqual(ready);
  });
});
