/**
 * Portal Plugin System — shared contract types.
 *
 * This module is the single source of truth for the plugin contract shared
 * between the server registry (this module) and the client runtime
 * (`portal-runtime`). It is pure types + string-literal constants: no runtime
 * logic and no server-only imports, so it is safe to import from anywhere.
 *
 * The shapes mirror the `PortalPlugin` CRD (portal.miloapis.com/v1alpha1) and
 * the `plugin-manifest.json` contract described in
 * `docs/enhancements/portal-plugin-system.md`.
 */

// ═══════════════════════════════════════════════════════════
// CRD identity (portal.miloapis.com/v1alpha1, cluster-scoped)
// ═══════════════════════════════════════════════════════════

export const PORTAL_PLUGIN_GROUP = 'portal.miloapis.com';
export const PORTAL_PLUGIN_VERSION = 'v1alpha1';
/** Plural resource name used in the Kubernetes REST path. */
export const PORTAL_PLUGIN_PLURAL = 'portalplugins';

/**
 * The real, shipped CRD (cloud-portal repo, config/crd/consumerportalplugin.yaml)
 * that the `platform` registry source watches. Distinct from `PORTAL_PLUGIN_*`
 * above, which is the generic `PortalPlugin` Kind the dev-only `kubeconfig`
 * source still targets (pre-dates the Consumer/Provider split).
 */
export const CONSUMER_PORTAL_PLUGIN_GROUP = 'portal.miloapis.com';
export const CONSUMER_PORTAL_PLUGIN_VERSION = 'v1alpha1';
export const CONSUMER_PORTAL_PLUGIN_PLURAL = 'consumerportalplugins';

/** Default manifest path appended to `assets.baseURL` when none is declared. */
export const DEFAULT_MANIFEST_PATH = '/plugin-manifest.json';

/**
 * Host SDK the portal advertises to plugins. A manifest whose `sdk.range` does
 * not match this version is loaded as `Compatible=False` (never served).
 * Re-exported from the real package (not a hand-copied literal) so the
 * compatibility check can never drift from what the host actually ships.
 */
export {
  SDK_NAME as HOST_SDK_NAME,
  SDK_VERSION as HOST_SDK_VERSION,
} from '@datum-cloud/portal-plugin-sdk';

// ═══════════════════════════════════════════════════════════
// Registry sources
// ═══════════════════════════════════════════════════════════

/**
 * Where a registry entry originated.
 * - `static`   — synthesized from `PORTAL_PLUGINS` (dev only).
 * - `kubeconfig`— watched from a local kwok cluster (dev only).
 * - `platform` — watched from the platform control plane (production; v1.x).
 */
export type PluginRegistrySource = 'static' | 'kubeconfig' | 'platform';

// ═══════════════════════════════════════════════════════════
// PortalPlugin spec (mirrors the CRD)
// ═══════════════════════════════════════════════════════════

/** Whether the plugin requires an Active ServiceEntitlement to be visible. */
export type PluginEntitlementRequirement = 'Required' | 'None';

export interface PluginAssets {
  /** HTTPS origin (service-team-operated) serving the built plugin. */
  baseURL: string;
  /** Path to the manifest under `baseURL`. Defaults to {@link DEFAULT_MANIFEST_PATH}. */
  manifestPath: string;
  /** Optional PEM bundle for an internal CA fronting `baseURL`. Server-only. */
  caBundle?: string;
}

export interface PluginVisibility {
  entitlement: PluginEntitlementRequirement;
  /** Optional OpenFeature flag key gating visibility. */
  featureFlag?: string;
}

/**
 * The `spec` of a PortalPlugin resource. In dev, the static/kubeconfig sources
 * synthesize equivalent specs so the downstream pipeline is identical.
 */
export interface PortalPluginSpec {
  /** Unique DNS label; the URL + asset-proxy segment. */
  slug: string;
  displayName: string;
  /** True when the winning ServiceConfiguration is Deprecated. */
  deprecated: boolean;
  /** Platform-operator kill switch; suspended plugins are never served. */
  suspend: boolean;
  /**
   * Canonical reverse-DNS id of the catalog Service (`Service.spec.serviceName`,
   * e.g. `compute.miloapis.com`). The primary key an Active ServiceEntitlement
   * is matched on. Absent for dev-synthesized specs.
   */
  serviceName?: string;
  /** Catalog Service object name (`spec.serviceRef.name`, e.g. `compute`). */
  serviceRefName?: string;
  assets: PluginAssets;
  visibility: PluginVisibility;
  /**
   * Rarely needed; assets are same-origin proxied. Entries are
   * `"<directive> <source>..."`, filtered by the allowlist in `server/csp.ts`.
   * Applied to every page of the portal, not just the plugin's own, so each
   * addition is a portal-wide trust decision made in service-catalog review.
   */
  contentSecurityPolicy?: string[];
}

// ═══════════════════════════════════════════════════════════
// plugin-manifest.json
// ═══════════════════════════════════════════════════════════

export const EXTENSION_NAV_PROJECT = 'portal.nav/project';
export const EXTENSION_PAGE_PROJECT = 'portal.page/project';
export const EXTENSION_CARD_PROJECT_HOME = 'portal.card/project-home';
export const EXTENSION_COLUMN_PROJECT_HOME = 'portal.column/project-home';
export const EXTENSION_DOCK_PROJECT = 'portal.dock/project';
export const EXTENSION_HEADER_PROJECT = 'portal.header/project';
export const EXTENSION_HERO_PROJECT_HOME = 'portal.hero/project-home';

/** The v1 extension types the host recognizes and renders. */
export const KNOWN_EXTENSION_TYPES = [
  EXTENSION_NAV_PROJECT,
  EXTENSION_PAGE_PROJECT,
  EXTENSION_CARD_PROJECT_HOME,
  EXTENSION_COLUMN_PROJECT_HOME,
  EXTENSION_DOCK_PROJECT,
  EXTENSION_HEADER_PROJECT,
  EXTENSION_HERO_PROJECT_HOME,
] as const;

export type KnownExtensionType = (typeof KNOWN_EXTENSION_TYPES)[number];

/** A single RBAC check that must pass for an extension to render. */
export interface PluginPermissionRequirement {
  group: string;
  resource: string;
  verb: string;
}

export interface PluginExtensionRequirements {
  permissions?: PluginPermissionRequirement[];
  /**
   * Canonical service id (`Service.spec.serviceName`, e.g.
   * `compute.datumapis.com`) whose Active ServiceEntitlement gates this
   * extension. When set, the host renders the extension only once the
   * project has an Active ServiceEntitlement matching this id (or the plugin
   * slug — see {@link NavProjectProperties.serviceRef} for the same match
   * rule). Omit to render unconditionally (once other requirements pass).
   */
  serviceRef?: string;
}

/**
 * A lazy reference into a manifest's `exposedModules`: `"ModuleName"` or
 * `"ModuleName.exportName"`. No plugin code loads until the extension renders.
 */
export interface CodeRef {
  $codeRef: string;
}

/** `portal.nav/project` — item in the project sidebar. */
export interface NavProjectProperties {
  id: string;
  title: string;
  /** A lucide icon name, resolved by the host. Never plugin code. */
  icon: string;
  /**
   * Path relative to the plugin's mount point. Required for live nav and when
   * {@link comingSoonMode} is `plugin`. Optional while `comingSoon` uses the
   * host holding page or an external bounce.
   */
  path: string;
  /**
   * Optional host category to nest under (`deliver` | `build` | `connect` |
   * `observe` | `settings`). When omitted or unknown, the host places the item
   * under a group named after the plugin's displayName.
   */
  section?: 'deliver' | 'build' | 'connect' | 'observe' | 'settings';
  /** Order within the section (or within the plugin's own group). */
  order?: number;
  /**
   * Soft-launch / beta marker for plugins only. When true, the host shows a
   * Coming Soon badge until the project has an Active ServiceEntitlement for
   * {@link serviceRef} (defaults to the plugin slug). Destination while Coming
   * Soon is controlled by {@link comingSoonMode}. Once entitled, the host uses
   * {@link path} as a normal live link and drops the badge.
   */
  comingSoon?: boolean;
  /**
   * Where Coming Soon clicks go (only when {@link comingSoon} is true):
   * - `holding` (default) — host `/coming-soon/:id` page; {@link roadmapUrl} is a CTA
   * - `plugin` — navigate to {@link path} (plugin landing / request-access UI)
   * - `external` — open {@link roadmapUrl} in a new tab
   */
  comingSoonMode?: 'holding' | 'plugin' | 'external';
  /**
   * Short body copy for the host holding page when {@link comingSoonMode} is
   * `holding` (or default).
   */
  description?: string;
  /**
   * External website / enhancement URL. Used as the holding-page “Learn more”
   * CTA, or as the bounce target when {@link comingSoonMode} is `external`
   * (required in that mode).
   */
  roadmapUrl?: string;
  /**
   * Canonical service id (`Service.spec.serviceName`, e.g.
   * `compute.datumapis.com`) whose Active ServiceEntitlement unlocks the live
   * path. Matched against entitlement `status.serviceName` (and
   * `spec.serviceRef.name` as a fallback). Defaults to the plugin slug when
   * omitted.
   */
  serviceRef?: string;
  /**
   * Optional nested items. When non-empty, the host renders this item as a
   * collapsible parent (no link of its own) and {@link path} is not used as a
   * destination — keep declaring it so older hosts, which ignore `children`,
   * still render a plain link. Coming Soon applies to the parent: children are
   * rendered only when the item is live or {@link comingSoonMode} is `plugin`,
   * since the `holding` and `external` modes have no live destination yet.
   */
  children?: NavProjectChild[];
}

/** A nested `portal.nav/project` item. Text-only: the host renders no child icons. */
export interface NavProjectChild {
  title: string;
  /**
   * Path relative to the plugin's mount point. Required unless the child has
   * its own non-empty {@link children}, in which case it is a collapsible
   * parent with no link.
   */
  path?: string;
  /** Order among siblings. */
  order?: number;
  children?: NavProjectChild[];
}

export interface NavProjectExtension {
  type: typeof EXTENSION_NAV_PROJECT;
  properties: NavProjectProperties;
  requirements?: PluginExtensionRequirements;
}

/**
 * How the portal frames a plugin page. `bare` drops the dashboard chrome
 * (sidebar, header, dock) so the page fills the window, e.g. a pop-out console.
 */
export type PageProjectLayout = 'default' | 'bare';

/** `portal.page/project` — routed page under the plugin mount. */
export interface PageProjectProperties {
  /** Path relative to the mount point; supports params and nesting. */
  path: string;
  component: CodeRef;
  layout?: PageProjectLayout;
}

export interface PageProjectExtension {
  type: typeof EXTENSION_PAGE_PROJECT;
  properties: PageProjectProperties;
  requirements?: PluginExtensionRequirements;
}

/** `portal.card/project-home` — card on the project home page. */
export interface CardProjectHomeProperties {
  title: string;
  component: CodeRef;
  order?: number;
}

export interface CardProjectHomeExtension {
  type: typeof EXTENSION_CARD_PROJECT_HOME;
  properties: CardProjectHomeProperties;
  requirements?: PluginExtensionRequirements;
}

/**
 * `portal.column/project-home` — a column in the project home page's row of
 * resource lists, next to the host's Domains and Recents columns. The host
 * draws the column heading (`title`, linking to `path` under the plugin
 * mount when given), the loading skeleton and the error boundary; the
 * plugin's component renders only the body (rows or an empty/enable state).
 *
 * Unlike `portal.card/project-home`, a column is usually declared without
 * `requirements.serviceRef`, so it can render an "enable this service" state
 * for projects that are not entitled yet. When `serviceRef` is declared, it
 * gates the column the same way it gates a card.
 */
export interface ColumnProjectHomeProperties {
  title: string;
  component: CodeRef;
  /** Mount-relative path the heading links to. Empty string is the plugin index. */
  path?: string;
  order?: number;
}

export interface ColumnProjectHomeExtension {
  type: typeof EXTENSION_COLUMN_PROJECT_HOME;
  properties: ColumnProjectHomeProperties;
  requirements?: PluginExtensionRequirements;
}

/** `portal.dock/project` — widget in the project bottom dock. */
export interface DockProjectProperties {
  id: string;
  title: string;
  /** A lucide icon name, resolved by the host. Never plugin code. */
  icon: string;
  component: CodeRef;
  order?: number;
  /**
   * The widget renders its own close control. The host then drops the close
   * button it otherwise overlays on the panel's top-right corner, which would
   * sit on top of the widget's own header controls. Every dock widget is
   * mounted with {@link DockWidgetProps} either way.
   */
  handlesClose?: boolean;
}

/**
 * The signed-in user, as the host hands it to plugin components. The same
 * values the portal's own Activity feed uses for its viewer, so a plugin that
 * renders `@datum-cloud/datum-ui/activity` can pass it straight through as
 * `currentUser` and the user's own changes read "You".
 */
export interface PluginCurrentUser {
  /** The iam User name (the session's `sub`), which activities carry as `spec.actor.uid`. */
  uid?: string;
  /** The user's email address, which activities carry as `spec.actor.name`. */
  email?: string;
}

/**
 * Props the host passes to every plugin component it renders: pages, service
 * mounts, cards, columns, heroes, header content, dock widgets and dialogs.
 * Extension points that define their own props (e.g. {@link DockWidgetProps})
 * add to these, and on a clash the extension point's own value wins.
 *
 * Additive contract: a component that ignores its props keeps working, and new
 * keys only ever get added. Read `currentUser` as optional; it is `undefined`
 * when no user is signed in, and older hosts don't pass it at all. It stands in
 * until the plugin SDK has a hook for the signed-in user.
 */
export interface PluginComponentProps {
  /** The signed-in user, or `undefined` when there is none. */
  currentUser?: PluginCurrentUser;
}

/** Props the host mounts every `portal.dock/project` component with. */
export interface DockWidgetProps extends PluginComponentProps {
  /** Closes the dock panel. */
  onClose: () => void;
  /**
   * Set when the page opened the dock to ask something, e.g. the project home's
   * "What do you want to connect first?". A new id means a new request, even
   * with the same text; widgets that can't take a prompt ignore it.
   */
  prompt?: { id: string; text: string };
  /**
   * Open this existing conversation, e.g. when the page hands its embedded
   * chat to the dock. A new value means switch to it.
   */
  chatId?: string;
  /** Reports the widget's current conversation, so the host can move it elsewhere. */
  onChatChange?: (chatId: string) => void;
  /**
   * Where the host placed the widget: the tall, narrow dock (default) or a wide
   * area in the page body.
   */
  placement?: 'dock' | 'inline';
  /**
   * Where the conversation is happening, so the assistant can adapt how it
   * answers. Sent with every turn; the assistant ignores names it doesn't know.
   */
  surface?: { name: 'home-first-run'; network?: string };
}

export interface DockProjectExtension {
  type: typeof EXTENSION_DOCK_PROJECT;
  properties: DockProjectProperties;
  requirements?: PluginExtensionRequirements;
}

/**
 * `portal.header/project` — small, inline content in the persistent top
 * header, rendered just left of the project search entry. Meant for a brief
 * hint or link (a badge, a short button), not a card — there is no `title`
 * and no wrapping chrome; the plugin's component is responsible for its own
 * compact styling. Every ready plugin's header extensions render inline,
 * side by side, in `order` (see `ProjectHeaderPluginContent`).
 */
export interface HeaderProjectProperties {
  component: CodeRef;
  order?: number;
}

export interface HeaderProjectExtension {
  type: typeof EXTENSION_HEADER_PROJECT;
  properties: HeaderProjectProperties;
  requirements?: PluginExtensionRequirements;
}

/**
 * `portal.hero/project-home` - the first step on an empty project's home page.
 * The host renders it in place of the resource columns until the project has a
 * network, then swaps it out on its own. No wrapping chrome and no props: the
 * plugin draws the whole card and reads the project from the route.
 */
export interface HeroProjectHomeProperties {
  title: string;
  component: CodeRef;
  order?: number;
}

export interface HeroProjectHomeExtension {
  type: typeof EXTENSION_HERO_PROJECT_HOME;
  properties: HeroProjectHomeProperties;
  requirements?: PluginExtensionRequirements;
}

/**
 * An extension type the host does not recognize. Tolerated, not fatal: the
 * registry records it and excludes it from rendering. The `{type, properties,
 * requirements}` envelope keeps growth additive.
 */
export interface UnknownExtension {
  type: string;
  properties?: Record<string, unknown>;
  requirements?: PluginExtensionRequirements;
}

export type KnownPluginExtension =
  | NavProjectExtension
  | PageProjectExtension
  | CardProjectHomeExtension
  | ColumnProjectHomeExtension
  | DockProjectExtension
  | HeaderProjectExtension
  | HeroProjectHomeExtension;

export type PluginExtension = KnownPluginExtension | UnknownExtension;

export interface PluginManifest {
  /** Canonical plugin id, e.g. `compute.miloapis.com`. */
  name: string;
  version: string;
  sdk: {
    name: string;
    range: string;
  };
  /** Module Federation remote entry filename, relative to `assets.baseURL`. */
  remoteEntry: string;
  /** Map of exposed module name → source path. `$codeRef` targets live here. */
  exposedModules: Record<string, string>;
  extensions: PluginExtension[];
}

// ═══════════════════════════════════════════════════════════
// Registry entry (server-held; the resolved runtime view)
// ═══════════════════════════════════════════════════════════

export type PluginConditionType = 'Discovered' | 'Compatible' | 'Ready';
export type PluginConditionStatus = 'True' | 'False' | 'Unknown';

export interface PluginCondition {
  type: PluginConditionType | string;
  status: PluginConditionStatus;
  reason: string;
  message?: string;
}

/** Portal-resolved snapshot of a live manifest, mirrored into CRD status. */
export interface PluginManifestSnapshot {
  version: string;
  sdkRange: string;
  digest: string;
  fetchedAt: string;
  /** Extension type → count, e.g. `{ "portal.nav/project": 1 }`. */
  extensions: Record<string, number>;
}

export interface PluginEntryStatus {
  observedGeneration?: number;
  conditions: PluginCondition[];
  manifest?: PluginManifestSnapshot;
}

/**
 * A single plugin as held in the server's in-memory registry. Carries the
 * spec, its provenance, the resolved manifest (absent when the manifest failed
 * to fetch or validate), and health conditions.
 */
export interface PluginRegistryEntry {
  spec: PortalPluginSpec;
  /** True for dev-sourced plugins (relaxed gating + "dev plugin" badge). */
  devMode: boolean;
  source: PluginRegistrySource;
  /** Resolved + validated manifest. Undefined when discovery failed. */
  manifest?: PluginManifest;
  /** `sha256:…` digest of the fetched manifest bytes. */
  manifestDigest?: string;
  status: PluginEntryStatus;
}

// ═══════════════════════════════════════════════════════════
// Public wire shape (GET /api/plugins) — sanitized for the browser
// ═══════════════════════════════════════════════════════════

/**
 * The browser-safe projection of a registry entry served by `GET /api/plugins`.
 * Deliberately omits `caBundle` and `assets.baseURL` — plugin origins are never
 * exposed to the browser. The client loads assets through
 * `/api/plugins/<slug>/…`; all plugin API calls go through the portal's
 * existing Milo control-plane proxy (`/api/proxy/…`), never a plugin-declared
 * backend.
 */
export interface PublicPlugin {
  slug: string;
  displayName: string;
  devMode: boolean;
  deprecated: boolean;
  source: PluginRegistrySource;
  manifest: {
    name: string;
    version: string;
    /** Filename to load via the asset proxy at `/api/plugins/<slug>/<remoteEntry>`. */
    remoteEntry: string;
    exposedModules: Record<string, string>;
    extensions: PluginExtension[];
  };
}
