// @vitest-environment jsdom
import CardAddedPage, { cardAddedOutcome, loader } from './card-added';
import { sessionContext } from '@/server/context';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createRoutesStub, RouterContextProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/layouts/blank.layout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const BASE = 'https://cloud.datum.net/billing/card-added';

describe('cardAddedOutcome', () => {
  it.each([
    ['?session=cs_test_a1', 'added'],
    ['?cancelled=true', 'cancelled'],
    ['?cancelled=true&session=cs_test_a1', 'cancelled'],
    ['', 'unknown'],
    ['?session=', 'unknown'],
    ['?session={CHECKOUT_SESSION_ID}', 'unknown'],
    ['?cancelled=yes', 'unknown'],
  ])('%s → %s', (query, outcome) => {
    expect(cardAddedOutcome(new URL(BASE + query))).toBe(outcome);
  });
});

describe('card added loader', () => {
  function run(query: string, sub?: string) {
    const context = new RouterContextProvider();
    if (sub) {
      context.set(sessionContext, { sub } as never);
    }
    return loader({
      request: new Request(BASE + query),
      context,
      params: {},
    } as never);
  }

  it('works with no session, without redirecting to sign in', () => {
    expect(run('?session=cs_test_a1')).toEqual({
      outcome: 'added',
      signedIn: false,
    });
  });

  it('notices a signed-in portal session', () => {
    expect(run('?cancelled=true', 'user-1')).toEqual({
      outcome: 'cancelled',
      signedIn: true,
    });
  });
});

describe('CardAddedPage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render(data: { outcome: string; signedIn: boolean }) {
    const Stub = createRoutesStub([
      { path: '/billing/card-added', Component: CardAddedPage, loader: () => data },
    ]);
    act(() => {
      root.render(<Stub initialEntries={['/billing/card-added']} />);
    });
    // Let the stub's loader settle and the page render.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return container.textContent ?? '';
  }

  it('confirms the card and points back to the terminal', async () => {
    const text = await render({ outcome: 'added', signedIn: false });
    expect(text).toContain('Your card has been added');
    expect(text).toContain('go back to your terminal');
    expect(text).not.toContain('Open the portal');
  });

  it('offers the portal to someone signed in', async () => {
    const text = await render({ outcome: 'added', signedIn: true });
    expect(text).toContain('Open the portal');
  });

  it('says nothing was charged when the card page was left', async () => {
    const text = await render({ outcome: 'cancelled', signedIn: true });
    expect(text).toContain('No card was added');
    expect(text).toContain('Nothing was charged');
    expect(text).toContain('Add a card in the portal instead');
  });

  it('explains itself when opened with no context', async () => {
    const text = await render({ outcome: 'unknown', signedIn: false });
    expect(text).toContain('Nothing to do here');
  });
});
