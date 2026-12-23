export const MAX_RECONNECT_DELAY_MS = 5000;

/** Never returns `null`, so ioredis keeps reconnecting across Redis restarts. */
export function reconnectDelay(times: number): number {
  return Math.min(times * 200, MAX_RECONNECT_DELAY_MS);
}
