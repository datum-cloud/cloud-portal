import AccountOrganizations from './index';
import type { Organization } from '@/resources/organizations';
import { organizationsListQueryKey } from '@/resources/organizations/organization.gql-queries';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, test } from 'vitest';

const acme = { name: 'acme', displayName: 'Acme', status: 'Active' } as Organization;
const avatars = { acme: [{ name: 'Ada Lovelace' }] };

const renderPage = (
  loaderRows: Organization[] | null,
  { list, members }: { list?: Organization[]; members?: typeof avatars }
) => {
  const queryClient = new QueryClient();
  if (list) queryClient.setQueryData(organizationsListQueryKey, { items: list, hasMore: false });
  if (members) {
    queryClient.setQueryData([...organizationsListQueryKey, 'member-avatars', ['acme']], members);
  }
  const router = createMemoryRouter(
    [{ id: 'orgs', path: '/', element: <AccountOrganizations />, loader: () => null }],
    {
      hydrationData: {
        loaderData: { orgs: { alertClosed: true, contactDefaults: {}, organizations: loaderRows } },
      },
    }
  );
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <NuqsTestingAdapter>
        <RouterProvider router={router} />
      </NuqsTestingAdapter>
    </QueryClientProvider>
  );
};

describe('AccountOrganizations', () => {
  test('shows avatars on the rows from the loader', () => {
    const html = renderPage([acme], { members: avatars });

    expect(html).toContain('Acme');
    expect(html).toContain('>AL<');
  });

  test('shows avatars on the fallback rows when the loader could not list them', () => {
    const html = renderPage(null, { list: [acme], members: avatars });

    expect(html).toContain('Acme');
    expect(html).toContain('>AL<');
  });

  test('shows the rows while the avatars are missing', () => {
    const html = renderPage(null, { list: [acme] });

    expect(html).toContain('Acme');
    expect(html).not.toContain('>AL<');
  });
});
