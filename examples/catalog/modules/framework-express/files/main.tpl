// canon:slot instrument
import { createApp } from './app.js';
import { env } from './env.js';
import { startServer } from './server.js';
// canon:slot imports

const app = createApp();
const server = await startServer(app, env.PORT);
process.stdout.write(`Listening on http://localhost:${env.PORT}\n`);

async function shutdown(): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  // canon:slot shutdown
}

process.once('SIGTERM', () => {
  void shutdown();
});
process.once('SIGINT', () => {
  void shutdown();
});
