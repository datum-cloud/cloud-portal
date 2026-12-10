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
});
