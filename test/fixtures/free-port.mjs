import { createServer } from 'node:net';

/** A random port in the range that nothing listens on. Keep 5060 and 5061 out of the range: fetch refuses them. */
export async function freePort(from, count) {
  for (let i = 0; i < 100; i++) {
    const port = from + Math.floor(Math.random() * count);
    const s = createServer();
    if (await new Promise(ok => s.once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true))))) return port;
  }
  throw new Error(`no free port from ${from} to ${from + count - 1}`);
}
