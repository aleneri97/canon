import express, { type ErrorRequestHandler, type Express } from 'express';
import { registerRoutes } from './common/route.js';
import { healthRoutes } from './health/health.handlers.js';
// canon:slot imports

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  response.status(500).json({ error: 'Internal Server Error' });
};

export function createApp(): Express {
  const app = express();
  // canon:slot middleware
  app.use(express.json());
  registerRoutes(app, healthRoutes);
  // canon:slot routes
  // canon:slot setup
  app.use((_request, response) => {
    response.status(404).json({ error: 'Not Found' });
  });
  app.use(errorHandler);
  return app;
}
