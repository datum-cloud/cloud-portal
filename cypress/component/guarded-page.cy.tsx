// Import from source file (not the `@/modules/rbac` barrel): the barrel
// intentionally excludes server-only entrypoints, and this deep import keeps
// any server-only code (prom-client, axios, control-plane SDK) out of the
// browser bundle Cypress builds for component tests.
import { GuardedPage } from '@/modules/rbac/components/GuardedPage';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

function withQuery(child: ReactNode) {
  const qc = new QueryClient();
  return <QueryClientProvider client={qc}>{child}</QueryClientProvider>;
}

describe('GuardedPage', () => {
  it('renders RestrictedState when loaderData.restricted is true', () => {
    cy.mount(
      withQuery(
        <GuardedPage
          loaderData={{ restricted: true }}
          restrictedTitle="Access restricted"
          restrictedMessage="You don't have permission to view this Application Load Balancer.">
          {() => <div data-cy="content">should not render</div>}
        </GuardedPage>
      )
    );

    cy.contains('Access restricted').should('be.visible');
    cy.contains("You don't have permission to view this Application Load Balancer.").should(
      'be.visible'
    );
    cy.get('[data-cy=content]').should('not.exist');
  });

  it('calls the render prop with (data, companions) when allowed', () => {
    cy.mount(
      withQuery(
        <GuardedPage
          loaderData={{
            restricted: false,
            data: { id: 'proxy-1', name: 'edge-a' },
            companions: { waf: { mode: 'Enforce' } },
          }}
          restrictedMessage="(unused)">
          {(data, companions) => (
            <>
              <div data-cy="data-name">{data.name}</div>
              <div data-cy="waf-mode">{companions.waf?.mode}</div>
            </>
          )}
        </GuardedPage>
      )
    );

    cy.get('[data-cy=data-name]').should('have.text', 'edge-a');
    cy.get('[data-cy=waf-mode]').should('have.text', 'Enforce');
  });

  it('seeds the query cache from seedCache before rendering children', () => {
    const qc = new QueryClient();
    cy.mount(
      <QueryClientProvider client={qc}>
        <GuardedPage
          loaderData={{
            restricted: false,
            data: { id: 'proxy-1' },
            companions: {},
          }}
          seedCache={({ data }) => [[['probe', data.id], { hydrated: true }]]}
          restrictedMessage="(unused)">
          {() => <div data-cy="ready">ready</div>}
        </GuardedPage>
      </QueryClientProvider>
    );

    cy.get('[data-cy=ready]')
      .should('exist')
      .then(() => {
        const cached = qc.getQueryData(['probe', 'proxy-1']);
        expect(cached).to.deep.equal({ hydrated: true });
      });
  });

  // A revisit: the watch marked the cached list stale when the page was left,
  // and the loader has just read it again. The child must not refetch it.
  it('seeds a stale list before a child query mounts, so the child does not refetch it', () => {
    const qc = new QueryClient();
    const key = ['probe', 'list'];
    qc.setQueryData(key, { items: ['cached'] }, { updatedAt: 0 });
    void qc.invalidateQueries({ queryKey: key, refetchType: 'none' });
    let fetches = 0;

    function Rows() {
      const { data } = useQuery({
        queryKey: key,
        queryFn: () => {
          fetches += 1;
          return Promise.resolve({ items: ['refetched'] });
        },
        staleTime: 300_000,
      });
      return <div data-cy="rows">{data?.items.join(',')}</div>;
    }

    cy.mount(
      <QueryClientProvider client={qc}>
        <GuardedPage
          loaderData={{ restricted: false, data: { items: ['loader'] }, companions: {} }}
          seedCache={({ data }) => [[key, data]]}
          restrictedMessage="(unused)">
          {() => <Rows />}
        </GuardedPage>
      </QueryClientProvider>
    );

    cy.get('[data-cy=rows]').should('have.text', 'loader');
    // Give a mount fetch time to land; it resolves on the next microtask.
    cy.wait(100);
    cy.get('[data-cy=rows]')
      .should('have.text', 'loader')
      .then(() => {
        expect(fetches).to.equal(0);
      });
  });

  // The loader read at 10 while the watch, still mounted, wrote b at 11.
  it('keeps a watch write newer than the loader snapshot, without refetching', () => {
    const qc = new QueryClient();
    const key = ['probe', 'list'];
    qc.setQueryData(key, { resourceVersion: '10', watchVersion: '11', items: ['b@11'] });
    let fetches = 0;

    function Rows() {
      const { data } = useQuery({
        queryKey: key,
        queryFn: () => {
          fetches += 1;
          return Promise.resolve({ resourceVersion: '12', items: ['refetched'] });
        },
        staleTime: 300_000,
      });
      return <div data-cy="rows">{data?.items.join(',')}</div>;
    }

    cy.mount(
      <QueryClientProvider client={qc}>
        <GuardedPage
          loaderData={{
            restricted: false,
            data: { resourceVersion: '10', items: ['b@10'] },
            companions: {},
          }}
          seedCache={({ data }) => [[key, data]]}
          restrictedMessage="(unused)">
          {() => <Rows />}
        </GuardedPage>
      </QueryClientProvider>
    );

    cy.wait(100);
    cy.get('[data-cy=rows]')
      .should('have.text', 'b@11')
      .then(() => {
        expect(fetches).to.equal(0);
      });
  });

  // Listed at 8; A was added at 9 while the page was away; the loader read at
  // 10; the watch updated B at 11 before the seed. Neither list is complete.
  it('keeps A from the loader and the newer B from the watch, then reads again', () => {
    type Row = { name: string; resourceVersion: string };
    const qc = new QueryClient();
    const key = ['probe', 'list'];
    qc.setQueryData(key, {
      resourceVersion: '8',
      watchVersion: '11',
      items: [{ name: 'b', resourceVersion: '11' }],
    });
    let fetches = 0;

    function Rows() {
      const { data } = useQuery<{ items: Row[] }>({
        queryKey: key,
        queryFn: () => {
          fetches += 1;
          // Held open so the test sees what the seed wrote.
          return new Promise<{ items: Row[] }>(() => {});
        },
        staleTime: 300_000,
      });
      return (
        <div data-cy="rows">
          {data?.items.map((r) => `${r.name}@${r.resourceVersion}`).join(',')}
        </div>
      );
    }

    cy.mount(
      <QueryClientProvider client={qc}>
        <GuardedPage
          loaderData={{
            restricted: false,
            data: {
              resourceVersion: '10',
              items: [
                { name: 'a', resourceVersion: '9' },
                { name: 'b', resourceVersion: '10' },
              ],
            },
            companions: {},
          }}
          seedCache={({ data }) => [[key, data]]}
          restrictedMessage="(unused)">
          {() => <Rows />}
        </GuardedPage>
      </QueryClientProvider>
    );

    cy.wait(100);
    cy.get('[data-cy=rows]')
      .should('have.text', 'a@9,b@11')
      .then(() => {
        expect(fetches).to.equal(1);
      });
  });
});
