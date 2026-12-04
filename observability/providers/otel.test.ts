import { REDACTED_SERVER_QUERY_PARAMS } from './otel';
import { SpanKind } from '@opentelemetry/api';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// instrumentation-http is a dependency of auto-instrumentations-node, not of
// the portal, so resolve it the way the portal's NodeSDK does.
const require = createRequire(import.meta.url);
const requireFromAuto = createRequire(require.resolve('@opentelemetry/auto-instrumentations-node'));
const { HttpInstrumentation } = requireFromAuto('@opentelemetry/instrumentation-http');

describe('OpenTelemetry server span query redaction', () => {
  const exporter = new InMemorySpanExporter();
  const instrumentation = new HttpInstrumentation({
    redactedQueryParamsServer: REDACTED_SERVER_QUERY_PARAMS,
  });
  let server: import('node:http').Server;
  let baseUrl: string;

  beforeAll(async () => {
    instrumentation.setTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] })
    );
    instrumentation.enable();
    // Load http after enabling so the instrumentation patches it.
    const http = require('node:http') as typeof import('node:http');
    server = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    instrumentation.disable();
    await new Promise((resolve) => server.close(resolve));
  });

  it('redacts the sign-in code and signed-storage params but keeps ordinary ones', async () => {
    await fetch(`${baseUrl}/auth/callback?code=one-time-code&X-Amz-Signature=sig123&lang=en`);

    const serverSpan = exporter.getFinishedSpans().find((span) => span.kind === SpanKind.SERVER);

    expect(serverSpan?.attributes['url.path']).toBe('/auth/callback');
    expect(serverSpan?.attributes['url.query']).toBe(
      'code=REDACTED&X-Amz-Signature=REDACTED&lang=en'
    );
  });
});
