import { PluginOutlet } from './plugin-outlet';
import { NonceProvider } from '@/hooks/useNonce';
import type { PublicPlugin } from '@/modules/plugins/types';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/providers/app.provider', () => ({ useApp: () => ({ user: undefined }) }));

const plugin = {
  slug: 'compute',
  displayName: 'Compute',
  devMode: false,
  manifest: {
    name: 'compute.example.com',
    remoteEntry: 'remoteEntry.js',
    extensions: [
      {
        type: 'portal.page/project',
        properties: { path: 'workloads', component: { $codeRef: 'WorkloadList' } },
      },
    ],
  },
} as unknown as PublicPlugin;

/** The server render of the plugin mount at `path`, as the document would carry it. */
function renderAt(path: string): string {
  return renderToString(
    <NonceProvider value="test-nonce">
      <MemoryRouter initialEntries={[`/project/p1/services/compute/${path}`]}>
        <Routes>
          <Route
            path="/project/:projectId/services/:serviceSlug/*"
            element={<PluginOutlet plugin={plugin} />}
          />
        </Routes>
      </MemoryRouter>
    </NonceProvider>
  );
}

const preloads = (html: string) => html.match(/<link rel="modulepreload"[^>]*>/g) ?? [];

describe('PluginOutlet entry preload', () => {
  it('asks for the plugin entry file in the server render', () => {
    const [link, ...rest] = preloads(renderAt('workloads'));

    expect(rest).toHaveLength(0);
    expect(link).toContain('href="/api/plugins/compute/remoteEntry.js"');
  });

  it('carries the CSP nonce, without which the policy blocks the preload', () => {
    expect(preloads(renderAt('workloads'))[0]).toContain('nonce="test-nonce"');
  });

  it('preloads nothing on an address the plugin has no page for', () => {
    expect(preloads(renderAt('nope'))).toHaveLength(0);
  });
});
