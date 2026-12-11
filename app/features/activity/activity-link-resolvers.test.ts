import { createResourceLinkResolver } from './activity-link-resolvers';
import { describe, expect, test } from 'vitest';

const resolve = createResourceLinkResolver('p1');

describe('createResourceLinkResolver', () => {
  test('load balancers link to their /alb overview, not the legacy /edge path', () => {
    expect(resolve({ apiGroup: 'networking.datumapis.com', kind: 'HTTPProxy', name: 'lb-1' })).toBe(
      '/project/p1/alb/lb-1/overview'
    );
  });

  test('domains link to their overview', () => {
    expect(resolve({ apiGroup: 'networking.datumapis.com', kind: 'Domain', name: 'd1' })).toBe(
      '/project/p1/domains/d1/overview'
    );
  });

  test('unknown kinds are not links', () => {
    expect(resolve({ apiGroup: 'example.com', kind: 'Widget', name: 'w' })).toBeUndefined();
  });

  test('record sets go to the DNS zone list, since their name is not a zone', () => {
    expect(
      resolve({
        apiGroup: 'dns.networking.miloapis.com',
        kind: 'DNSRecordSet',
        name: 'z1-txt-apex',
      })
    ).toBe('/project/p1/dns-zones');
  });

  test('service account keys go to the service account list, since their name is a key ID', () => {
    expect(
      resolve({
        apiGroup: 'identity.miloapis.com',
        kind: 'ServiceAccountKey',
        name: '394189234489',
      })
    ).toBe('/project/p1/service-accounts');
  });

  test('workloads link to the compute plugin when it is mounted', () => {
    const withCompute = createResourceLinkResolver('p1', { computePluginSlug: 'compute' });
    expect(withCompute({ apiGroup: 'compute.datumapis.com', kind: 'Workload', name: 'web' })).toBe(
      '/project/p1/services/compute/web'
    );
  });

  test('workloads are plain text without the compute plugin', () => {
    expect(
      resolve({ apiGroup: 'compute.datumapis.com', kind: 'Workload', name: 'web' })
    ).toBeUndefined();
  });
});
