/**
 * Shared lazy loader for plugin components (pages and cards) — CLIENT-ONLY.
 *
 * Plugin bundles are client-rendered: the server emits the fallback and the
 * plugin hydrates on the client (see the enhancement's SSR note). The hydration
 * snapshot keeps Module Federation's `loadRemote` from ever running during the
 * server render, and the hydration render matches the server's fallback so
 * there is no hydration mismatch. On the client, that same render starts the
 * fetch so it overlaps hydration instead of waiting for an effect.
 *
 * Loading uses React 19's `use()` over a module-level promise cache rather than
 * a render-created `React.lazy`, so component identity is stable and no
 * component is constructed during render.
 *
 * The SSR gate is a hydration snapshot, not a mount effect. A mount effect
 * paints the fallback on every client navigation — including when the bundle
 * is already cached — and that frame shows up before the plugin's own
 * skeleton. After hydration, client renders skip the fallback and suspend
 * only while the bundle is actually in flight.
 *
 * The federation host itself (`@module-federation/runtime` plus the shared
 * module table) is imported dynamically, so it is fetched only when a plugin
 * component actually mounts, never as part of a project page's own bundle.
 * The guard in lazy-plugin-component.test.ts keeps it that way.
 *
 * Every plugin component it renders gets the host's {@link PluginComponentProps}
 * (the signed-in user), merged under the extension point's own
 * `componentProps`.
 */
import type { PluginRemoteRef } from './federation-host';
import { useHydrated } from '@/hooks/useHydrated';
import type { PluginComponentProps, PluginCurrentUser } from '@/modules/plugins/types';
import { useApp } from '@/providers/app.provider';
import type { User } from '@/resources/users';
import { Suspense, use, useMemo, type ComponentType, type ReactNode } from 'react';

/**
 * The signed-in user as plugins see it. Same mapping as the portal's own
 * Activity feed (`toActivityCurrentUser` in
 * `app/features/activity/datum-ui/adapters.ts`): `uid` is the iam User name
 * (`user.sub`), not the object's Kubernetes UID. Kept here rather than imported
 * so project pages don't pull the Activity module into their bundle.
 */
export function toPluginCurrentUser(user: User | undefined): PluginCurrentUser | undefined {
  if (!user?.sub && !user?.email) return undefined;
  return { uid: user.sub, email: user.email };
}

/**
 * The props a plugin component is rendered with: the host's props, then the
 * extension point's `componentProps`, which win on a clash.
 */
export function mergePluginComponentProps(
  hostProps: PluginComponentProps,
  componentProps: object | undefined
): PluginComponentProps & Record<string, unknown> {
  return { ...hostProps, ...componentProps };
}

/**
 * Cache of in-flight/resolved plugin component promises, keyed by container
 * name + code ref. Module-level so the promise identity is stable across
 * renders (a requirement of `use()`) and survives remounts.
 */
const componentPromiseCache = new Map<string, Promise<ComponentType<unknown>>>();

function getComponentPromise(
  ref: PluginRemoteRef,
  codeRef: string
): Promise<ComponentType<unknown>> {
  const key = `${ref.remoteName}::${codeRef}`;
  const cached = componentPromiseCache.get(key);
  if (cached) return cached;

  const promise = import('./federation-host')
    .then(({ loadPluginComponent }) => loadPluginComponent(ref, codeRef))
    .catch((error: unknown) => {
      // Evict a failed load so a retry (error-boundary reset or re-navigation)
      // re-attempts the load instead of re-throwing the same rejection forever.
      componentPromiseCache.delete(key);
      throw error;
    });
  componentPromiseCache.set(key, promise);
  return promise;
}

function ResolvedPluginComponent({
  pluginRef,
  codeRef,
  props,
}: {
  pluginRef: PluginRemoteRef;
  codeRef: string;
  props: PluginComponentProps & Record<string, unknown>;
}) {
  const Component = use(getComponentPromise(pluginRef, codeRef)) as ComponentType<
    PluginComponentProps & Record<string, unknown>
  >;
  // Rendering a runtime-resolved component is the whole point of the plugin
  // system; the module-level promise cache keeps this identity stable.
  return <Component {...props} />;
}

/**
 * Lazily load and render a plugin component by `$codeRef`, showing `fallback`
 * during SSR, hydration, and while the bundle loads. Must be rendered inside
 * a plugin ErrorBoundary — a load or render failure throws to it.
 */
export function LazyPluginComponent({
  pluginRef,
  codeRef,
  componentProps,
  fallback,
}: {
  pluginRef: PluginRemoteRef;
  codeRef: string;
  /**
   * Props for the plugin component, for extension points that define some
   * (dock widgets, dialogs). Added to {@link PluginComponentProps}, and win
   * over them on a clash.
   */
  componentProps?: object;
  fallback: ReactNode;
}) {
  const hydrated = useHydrated();
  const { user } = useApp();
  const currentUser = useMemo(() => toPluginCurrentUser(user), [user]);
  const props = useMemo(
    () => mergePluginComponentProps({ currentUser }, componentProps),
    [currentUser, componentProps]
  );

  if (!hydrated) {
    if (typeof window !== 'undefined') {
      // Failure is retried when the hydrated render suspends on the same load.
      void getComponentPromise(pluginRef, codeRef).catch(() => {});
    }
    return <>{fallback}</>;
  }

  return (
    <Suspense fallback={fallback}>
      <ResolvedPluginComponent pluginRef={pluginRef} codeRef={codeRef} props={props} />
    </Suspense>
  );
}
