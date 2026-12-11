import { readSidFromIdToken } from './sid';
import { describe, expect, test } from 'vitest';

const idTokenWith = (claims: Record<string, unknown>) => `x.${btoa(JSON.stringify(claims))}.y`;

describe('readSidFromIdToken', () => {
  test('returns the sid claim of an id token', () => {
    expect(readSidFromIdToken(idTokenWith({ sid: 'S1' }))).toBe('S1');
  });

  test('returns null for a malformed id token', () => {
    expect(() => readSidFromIdToken('not-a-jwt')).not.toThrow();
    expect(readSidFromIdToken('not-a-jwt')).toBeNull();
  });

  test('returns null when the token is missing or the sid is empty or not a string', () => {
    expect(readSidFromIdToken(null)).toBeNull();
    expect(readSidFromIdToken(undefined)).toBeNull();
    expect(readSidFromIdToken(idTokenWith({ sid: '' }))).toBeNull();
    expect(readSidFromIdToken(idTokenWith({ sid: 42 }))).toBeNull();
    expect(readSidFromIdToken(idTokenWith({}))).toBeNull();
  });
});
