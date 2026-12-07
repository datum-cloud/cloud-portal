import { preferFresherQueryData } from './prefer-fresher-query-data';
import { describe, expect, test } from 'vitest';

describe('preferFresherQueryData', () => {
  test('seeds empty cache with the incoming value', () => {
    expect(preferFresherQueryData(undefined, { resourceVersion: '1', name: 'a' })).toEqual({
      resourceVersion: '1',
      name: 'a',
    });
  });

  test('keeps a watched object when the loader snapshot is older', () => {
    const watched = { resourceVersion: '12', status: 'Ready' };
    const loader = { resourceVersion: '8', status: 'Pending' };
    expect(preferFresherQueryData(watched, loader)).toBe(watched);
  });

  test('takes a newer loader snapshot over cache', () => {
    const cache = { resourceVersion: '8', status: 'Pending' };
    const loader = { resourceVersion: '12', status: 'Ready' };
    expect(preferFresherQueryData(cache, loader)).toBe(loader);
  });

  test('keeps a list the watch moved past the loader snapshot', () => {
    // Both lists were read at 10; the watch then wrote b at 11 into the cache.
    const watched = {
      resourceVersion: '10',
      watchVersion: '11',
      items: [{ name: 'b', resourceVersion: '11' }],
    };
    const loader = { resourceVersion: '10', items: [{ name: 'b', resourceVersion: '10' }] };
    expect(preferFresherQueryData(watched, loader)).toBe(watched);
  });

  test('takes a loader list that read past every watch write', () => {
    const watched = { resourceVersion: '8', watchVersion: '9', items: [] };
    const loader = { resourceVersion: '12', items: [] };
    expect(preferFresherQueryData(watched, loader)).toBe(loader);
  });

  test('does not block list seeds that have no resourceVersion', () => {
    const cache = [{ name: 'a' }];
    const incoming = [{ name: 'a' }, { name: 'b' }];
    expect(preferFresherQueryData(cache, incoming)).toBe(incoming);
  });
});
