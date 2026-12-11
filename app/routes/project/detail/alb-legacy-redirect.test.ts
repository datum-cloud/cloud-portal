import { loader } from './alb-legacy-redirect';
import type { LoaderFunctionArgs } from 'react-router';
import { describe, expect, test } from 'vitest';

function redirectFor(url: string, params: LoaderFunctionArgs['params']) {
  const response = loader({
    request: new Request(url),
    params,
    context: {},
  } as LoaderFunctionArgs);
  return { status: response.status, location: response.headers.get('Location') };
}

describe('legacy /edge redirect', () => {
  test('a document request keeps the rest of the path and the query', () => {
    expect(
      redirectFor('http://portal.test/project/p1/edge/lb-1/backends?tab=a', {
        projectId: 'p1',
        '*': 'lb-1/backends',
      })
    ).toEqual({ status: 308, location: '/project/p1/alb/lb-1/backends?tab=a' });
  });

  test('a client-side data request does not leak .data or _routes', () => {
    expect(
      redirectFor(
        'http://portal.test/project/p1/edge/lb-1.data?_routes=routes%2Fproject%2Fdetail%2Falb-legacy-redirect',
        { projectId: 'p1', '*': 'lb-1' }
      )
    ).toEqual({ status: 308, location: '/project/p1/alb/lb-1' });
  });

  test('the bare /edge path goes to the load balancer list', () => {
    expect(
      redirectFor('http://portal.test/project/p1/edge.data?_routes=x', { projectId: 'p1' })
    ).toEqual({ status: 308, location: '/project/p1/alb' });
  });
});
