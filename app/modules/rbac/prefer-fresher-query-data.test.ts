import { decideSeed, preferFresherQueryData } from './prefer-fresher-query-data';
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

type Row = { name: string; resourceVersion: string };
const row = (name: string, resourceVersion: string): Row => ({ name, resourceVersion });
const names = (list: unknown) =>
  (list as { items: Row[] }).items.map((r) => `${r.name}@${r.resourceVersion}`);

describe('decideSeed', () => {
  test('seeds an empty cache without a read', () => {
    const loader = { resourceVersion: '10', items: [row('a', '9')] };
    expect(decideSeed(undefined, loader)).toEqual({ value: loader, refetch: false });
  });

  test('takes a loader list that read past everything the cache saw', () => {
    const cache = { resourceVersion: '8', watchVersion: '9', items: [row('b', '9')] };
    const loader = { resourceVersion: '12', items: [row('a', '11'), row('b', '9')] };
    expect(decideSeed(cache, loader)).toEqual({ value: loader, refetch: false });
  });

  test('keeps the cache when both share a baseline and the watch went further', () => {
    const cache = { resourceVersion: '10', watchVersion: '11', items: [row('b', '11')] };
    const loader = { resourceVersion: '10', items: [row('b', '10')] };
    expect(decideSeed(cache, loader)).toEqual({ value: cache, refetch: false });
  });

  test('keeps the cache when the loader read an older baseline', () => {
    const cache = { resourceVersion: '12', items: [row('b', '12')] };
    const loader = { resourceVersion: '10', items: [row('b', '10')] };
    expect(decideSeed(cache, loader)).toEqual({ value: cache, refetch: false });
  });

  // Listed at 8; A added at 9 while away; the loader reads at 10; the watch
  // updates B at 11 before the seed. Neither list alone is complete.
  test('keeps A from the loader and the newer B from the watch, then reads again', () => {
    const cache = { resourceVersion: '8', watchVersion: '11', items: [row('b', '11')] };
    const loader = { resourceVersion: '10', items: [row('a', '9'), row('b', '10')] };
    const decision = decideSeed(cache, loader);
    expect(names(decision.value)).toEqual(['a@9', 'b@11']);
    expect(decision.refetch).toBe(true);
  });

  test('keeps a row the watch added after the loader read', () => {
    const cache = { resourceVersion: '8', watchVersion: '11', items: [row('c', '11')] };
    const loader = { resourceVersion: '10', items: [row('a', '9')] };
    const decision = decideSeed(cache, loader);
    expect(names(decision.value)).toEqual(['a@9', 'c@11']);
    expect(decision.refetch).toBe(true);
  });

  test('reads again when an ambiguous list has rows it cannot match', () => {
    const cache = { resourceVersion: '8', watchVersion: '11', items: [{ id: 1 }] };
    const loader = { resourceVersion: '10', items: [{ id: 2 }] };
    expect(decideSeed(cache, loader)).toEqual({ value: loader, refetch: true });
  });

  test('keeps a watched object newer than the loader without a read', () => {
    const watched = { resourceVersion: '12', status: 'Ready' };
    const loader = { resourceVersion: '8', status: 'Pending' };
    expect(decideSeed(watched, loader)).toEqual({ value: watched, refetch: false });
  });
});
