import { redisClient } from './connection';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterAll, expect, test, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  enabled: true,
  url: 'redis://127.0.0.1:1',
  maxRetries: 3,
  connectTimeout: 1000,
  commandTimeout: 1000,
  keyPrefix: 'test:',
}));
vi.mock('./config', () => ({ redisConfig: settings }));
vi.mock('@/modules/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const sockets = new Set<Socket>();
let server: Server | null = null;

function startRedis(port: number): Promise<number> {
  const next = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.on('data', (chunk) => {
      const commands = chunk.toString().match(/^\*\d+\r\n/gm) ?? [];
      const isInfo = /\r\ninfo\r\n/i.test(chunk.toString());
      for (const _ of commands) socket.write(isInfo ? '$9\r\nloading:0\r\n' : '+PONG\r\n');
    });
  });
  server = next;
  return new Promise((resolve) => {
    next.listen(port, '127.0.0.1', () => resolve((next.address() as AddressInfo).port));
  });
}

async function stopRedis(): Promise<void> {
  const current = server;
  server = null;
  for (const socket of sockets) socket.destroy();
  if (current) await new Promise((resolve) => current.close(resolve));
}

afterAll(async () => {
  redisClient?.disconnect();
  await stopRedis();
});

test('reconnects by itself after an outage longer than the retry limit', async () => {
  const client = redisClient!;
  const port = await startRedis(0);
  client.options.port = port;
  await client.ping();
  expect(client.status).toBe('ready');

  let attempts = 0;
  client.on('reconnecting', () => attempts++);
  await stopRedis();
  await vi.waitFor(() => expect(attempts).toBeGreaterThan(settings.maxRetries + 1), {
    timeout: 8000,
    interval: 50,
  });
  await expect(client.ping()).rejects.toThrow();

  await startRedis(port);
  await vi.waitFor(() => expect(client.status).toBe('ready'), { timeout: 8000, interval: 50 });
  await expect(client.ping()).resolves.toBe('PONG');
}, 30_000);
