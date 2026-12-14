/**
 * Shared by the `--import` preloads (instrument.js, instrument.dev.js).
 *
 * OpenTelemetry patches a module when it is loaded. If the SDK starts after the
 * app has already imported `node:http`, axios and the rest, nothing triggers
 * the patch: incoming requests get no server span, axios sends no
 * `traceparent`, and undici spans have no parent. A preload runs before the
 * entry script, so the SDK is running before any app module loads.
 *
 * ES modules are only patched through a loader hook, so this registers
 * import-in-the-middle first. The message channel limits the hook to the
 * modules an instrumentation asks for, instead of wrapping every import.
 */
import { createAddHookMessageChannel } from 'import-in-the-middle';
import { register } from 'node:module';

/**
 * Set once the hook is registered. The Sentry provider reads it and skips
 * registering a second copy of the same hook.
 */
export const ESM_LOADER_HOOKS_KEY = Symbol.for('datum.cloud-portal.esm-loader-hooks');

function registerEsmLoaderHooks() {
  try {
    const { registerOptions, waitForAllMessagesAcknowledged } = createAddHookMessageChannel();
    register('import-in-the-middle/hook.mjs', import.meta.url, registerOptions);
    globalThis[ESM_LOADER_HOOKS_KEY] = true;
    return waitForAllMessagesAcknowledged;
  } catch (error) {
    console.warn('⚠️ Could not register the ESM loader hook:', error?.message || error);
    return null;
  }
}

/**
 * Registers the loader hook, then loads and initializes observability.
 * Never throws: the server starts without observability rather than not at all.
 *
 * @param {() => Promise<{ initializeObservability: () => Promise<unknown> }>} loadObservability
 */
export async function preloadObservability(loadObservability) {
  const waitForHooks = registerEsmLoaderHooks();

  try {
    console.log('📊 Loading observability services before the app...');
    const { initializeObservability } = await loadObservability();
    const results = await initializeObservability();
    console.log('📊 Observability initialization results:', results);
  } catch (error) {
    console.warn(
      '⚠️ Observability initialization failed, continuing without observability:',
      error?.message || error
    );
  }

  // The instrumentations sent their module names to the hook thread. Wait for
  // it to have them before the app's imports reach it.
  await waitForHooks?.();
}
