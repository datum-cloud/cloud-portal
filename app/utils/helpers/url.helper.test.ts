import { redactQuerySecrets, toExternalHref } from './url.helper';
import { describe, expect, test } from 'vitest';

describe('toExternalHref', () => {
  test('keeps an https registrar URL as-is', () => {
    expect(toExternalHref('https://www.namecheap.com/')).toBe('https://www.namecheap.com/');
  });

  test('keeps an http URL so we do not break registrars without TLS redirects', () => {
    expect(toExternalHref('http://www.godaddy.com')).toBe('http://www.godaddy.com/');
  });

  test('prepends https to a bare host as reported by some RDAP servers', () => {
    expect(toExternalHref('www.namecheap.com')).toBe('https://www.namecheap.com/');
  });

  test('trims surrounding whitespace before parsing', () => {
    expect(toExternalHref('  https://porkbun.com  ')).toBe('https://porkbun.com/');
  });

  test('returns null for empty or missing input', () => {
    expect(toExternalHref(undefined)).toBeNull();
    expect(toExternalHref(null)).toBeNull();
    expect(toExternalHref('')).toBeNull();
    expect(toExternalHref('   ')).toBeNull();
  });

  test('refuses non-http schemes so a bad registrar record cannot inject a script link', () => {
    expect(toExternalHref('javascript:alert(1)')).toBeNull();
    expect(toExternalHref('data:text/html,hi')).toBeNull();
    expect(toExternalHref('mailto:abuse@example.com')).toBeNull();
  });

  test('refuses values that are not a hostname', () => {
    expect(toExternalHref('Private')).toBeNull();
    expect(toExternalHref('not a url')).toBeNull();
  });
});

describe('redactQuerySecrets', () => {
  test('redacts the sign-in code and state from a callback URL, keeping other params', () => {
    expect(
      redactQuerySecrets('https://cloud.datum.net/auth/callback?code=abc123&state=xyz&lang=en')
    ).toBe('https://cloud.datum.net/auth/callback?code=[REDACTED]&state=[REDACTED]&lang=en');
  });

  test('redacts tokens in a path, a bare query string, and a fragment', () => {
    expect(redactQuerySecrets('/cb?foo=1&access_token=t&ID_TOKEN=i')).toBe(
      '/cb?foo=1&access_token=[REDACTED]&ID_TOKEN=[REDACTED]'
    );
    expect(redactQuerySecrets('code=abc&session_state=s')).toBe(
      'code=[REDACTED]&session_state=[REDACTED]'
    );
    expect(redactQuerySecrets('/cb#refresh_token=r')).toBe('/cb#refresh_token=[REDACTED]');
  });

  test('leaves params that only contain a sensitive name alone', () => {
    expect(redactQuerySecrets('/org?zipcode=123&tokenType=a')).toBe('/org?zipcode=123&tokenType=a');
  });

  // URL parsers decode names, so the app reads `%63ode` as `code`.
  test('redacts a sensitive name sent percent-encoded, keeping the name as sent', () => {
    expect(redactQuerySecrets('/auth/callback?%63ode=abc&lang=en')).toBe(
      '/auth/callback?%63ode=[REDACTED]&lang=en'
    );
    expect(redactQuerySecrets('%63ode=abc&id%5Ftoken=i')).toBe(
      '%63ode=[REDACTED]&id%5Ftoken=[REDACTED]'
    );
  });

  test('leaves an encoded ordinary name and a malformed encoding alone', () => {
    expect(redactQuerySecrets('/cb?%6Cang=en&%E0%A4%A=x')).toBe('/cb?%6Cang=en&%E0%A4%A=x');
  });

  test('does not read a path segment with = as a query parameter', () => {
    expect(redactQuerySecrets('/a=b/c?code=abc')).toBe('/a=b/c?code=[REDACTED]');
  });
});
