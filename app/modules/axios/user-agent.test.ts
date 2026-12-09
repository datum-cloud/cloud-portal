import { upstreamUserAgent } from './user-agent';
import { describe, expect, it } from 'vitest';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

describe('upstreamUserAgent', () => {
  it('puts the portal ahead of the browser User-Agent, which stays unchanged', () => {
    expect(upstreamUserAgent(BROWSER_UA, '2.7.1')).toBe(`datum-cloud-portal/2.7.1 ${BROWSER_UA}`);
  });

  it.each([undefined, null, '', '   '])(
    'is the portal alone without a browser User-Agent (%j)',
    (browserUserAgent) => {
      expect(upstreamUserAgent(browserUserAgent, '2.7.1')).toBe('datum-cloud-portal/2.7.1');
    }
  );

  it('never prefixes a User-Agent that is already the portal', () => {
    const own = `datum-cloud-portal/2.7.0 ${BROWSER_UA}`;

    expect(upstreamUserAgent(own, '2.7.1')).toBe(own);
    expect(upstreamUserAgent(upstreamUserAgent(BROWSER_UA, '2.7.1'), '2.7.1')).toBe(
      `datum-cloud-portal/2.7.1 ${BROWSER_UA}`
    );
  });

  it.each([
    ['v2.7.1', 'v2.7.1'],
    ['2.7.1-rc.1+build.5', '2.7.1-rc.1+build.5'],
    ['feat/some branch', 'featsomebranch'],
    ['1.0 (x)\r\nX-Injected: 1', '1.0xX-Injected1'],
    ['', 'dev'],
    ['///', 'dev'],
  ])('reduces the version %j to %j', (version, token) => {
    expect(upstreamUserAgent(null, version)).toBe(`datum-cloud-portal/${token}`);
  });

  it('uses the app version by default', () => {
    expect(upstreamUserAgent()).toMatch(/^datum-cloud-portal\/[A-Za-z0-9._+-]+$/);
  });
});
