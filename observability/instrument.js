/**
 * Production preload. Loaded with `node --import ./observability/instrument.js`
 * (package.json `start`, Dockerfile CMD) so OpenTelemetry is running before
 * start.js loads the server bundle. See preload.js.
 */
import { preloadObservability } from './preload.js';

await preloadObservability(() => import('../build/observability/index.js'));
