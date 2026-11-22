import type { Express } from 'express';
import { startServer } from '../../src/server.js';

// Starts an app on a free port for a spec and says where it is; `close` stops it.
export async function listen(app: Express): Promise<{ base: string; close: () => void }> {
  const server = await startServer(app, 0);
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { base: `http://localhost:${port}`, close: () => void server.close() };
}
