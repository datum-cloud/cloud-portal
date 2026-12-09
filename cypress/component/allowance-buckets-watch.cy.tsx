import { WatchProvider } from '@/modules/watch/watch.context';
import type { watchManager } from '@/modules/watch/watch.manager';
import { allowanceBucketKeys, useAllowanceBucketsWatch } from '@/resources/allowance-buckets';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Subscribe = (options: { startVersion?: () => string | undefined }) => () => void;

/** A watch manager that records each subscribe and the version it would start from. */
function fakeManager() {
  const started: Array<string | undefined> = [];
  const subscribe: Subscribe = (options) => {
    started.push(options.startVersion?.());
    return () => {};
  };
  const manager = {
    buildChannelKey: () => 'allowancebuckets::p1',
    subscribe,
  } as unknown as typeof watchManager;
  return { manager, started };
}

function Watch() {
  useAllowanceBucketsWatch('project', 'p1');
  return <div data-e2e="mounted" />;
}

function mount(qc: QueryClient, manager: typeof watchManager) {
  cy.mount(
    <QueryClientProvider client={qc}>
      <WatchProvider manager={manager}>
        <Watch />
      </WatchProvider>
    </QueryClientProvider>
  );
  cy.get('[data-e2e="mounted"]').should('exist');
}

const key = allowanceBucketKeys.list('project', 'p1');

describe('useAllowanceBucketsWatch', () => {
  it('waits for the bucket list, then starts from the version it was read at', () => {
    const qc = new QueryClient();
    const { manager, started } = fakeManager();
    mount(qc, manager);

    cy.wrap(started).should('have.length', 0);
    cy.then(() => qc.setQueryData(key, { items: [], resourceVersion: '42' }));
    cy.wrap(started).should('deep.equal', ['42']);
  });

  it('starts at once from a list already cached', () => {
    const qc = new QueryClient();
    qc.setQueryData(key, { items: [], resourceVersion: '42' });
    const { manager, started } = fakeManager();
    mount(qc, manager);

    cy.wrap(started).should('deep.equal', ['42']);
  });
});
