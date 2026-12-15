/**
 * Development preload. dev-start.js passes it to the vite process with
 * `--import`, because that process, not dev-start.js, serves the requests.
 * tsImport loads the TypeScript source without registering tsx for the whole
 * vite process. See preload.js.
 */
import { preloadObservability } from './preload.js';
import { tsImport } from 'tsx/esm/api';

await preloadObservability(() => tsImport('./index.ts', import.meta.url));
