import { skipRevalidateOnSearchChange } from './revalidate.helper';
import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { describe, expect, test } from 'vitest';

function args(from: string, to: string, formMethod?: string): ShouldRevalidateFunctionArgs {
  return {
    currentUrl: new URL(from, 'http://portal.test'),
    nextUrl: new URL(to, 'http://portal.test'),
    currentParams: {},
    nextParams: {},
    formMethod,
    defaultShouldRevalidate: true,
  } as ShouldRevalidateFunctionArgs;
}

describe('skipRevalidateOnSearchChange', () => {
  test('skips when only the query string changes', () => {
    expect(
      skipRevalidateOnSearchChange(args('/account/activity', '/account/activity?activity=act-1'))
    ).toBe(false);
  });

  test('revalidates on a new path', () => {
    expect(skipRevalidateOnSearchChange(args('/account/activity', '/account/general'))).toBe(true);
  });

  test('revalidates after a form submission on the same path', () => {
    expect(
      skipRevalidateOnSearchChange(args('/account/general', '/account/general?x=1', 'POST'))
    ).toBe(true);
  });
});
