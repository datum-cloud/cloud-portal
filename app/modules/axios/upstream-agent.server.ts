/**
 * Shared connection pools for calls from the BFF to the API server, the
 * GraphQL gateway and the watch API.
 *
 * Node's defaults close an idle upstream connection after 4-5 s, so a page
 * load after a short pause paid a fresh DNS, TCP and TLS handshake for every
 * parallel call. These pools keep idle connections for a minute instead. The
 * API gateway (Envoy Gateway, no ClientTrafficPolicy override) closes idle
 * connections after its 1 h default, so the upstream never closes first. A
 * server that sends a shorter `Keep-Alive: timeout` hint is still honoured.
 *
 * Outbound only: the inbound keep-alive is set on the HTTP server in entry.ts.
 */
import http from 'node:http';
import https from 'node:https';
import { Agent } from 'undici';

export const UPSTREAM_IDLE_TIMEOUT_MS = 60_000;

/** Upper bound on a server's `Keep-Alive: timeout` hint. */
const UPSTREAM_MAX_IDLE_TIMEOUT_MS = 600_000;

/** Idle sockets kept per origin. Active sockets stay unbounded. */
const UPSTREAM_MAX_FREE_SOCKETS = 64;

const nodeAgentOptions: http.AgentOptions = {
  keepAlive: true,
  timeout: UPSTREAM_IDLE_TIMEOUT_MS,
  maxFreeSockets: UPSTREAM_MAX_FREE_SOCKETS,
};

/** For the server axios instance. TLS trust still includes NODE_EXTRA_CA_CERTS. */
export const upstreamHttpAgent = new http.Agent(nodeAgentOptions);
export const upstreamHttpsAgent = new https.Agent(nodeAgentOptions);

/**
 * For raw `fetch` calls. Passed per call rather than set as the global
 * dispatcher, so auth, telemetry and plugin fetches keep their own settings.
 * Body and header timeouts keep undici's defaults, as before.
 */
export const upstreamDispatcher = new Agent({
  keepAliveTimeout: UPSTREAM_IDLE_TIMEOUT_MS,
  keepAliveMaxTimeout: UPSTREAM_MAX_IDLE_TIMEOUT_MS,
});

/** `fetch` through the shared upstream pool. */
export function upstreamFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  // Node's fetch accepts an undici dispatcher; the DOM RequestInit type does not list it.
  return fetch(input, { ...init, dispatcher: upstreamDispatcher } as RequestInit);
}
