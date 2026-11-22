import express from 'express';
import { listen } from '../../test/helpers/listen.js';
import { registerRoutes } from '../common/route.js';
import { type HealthResponse, healthRoutes, healthSchema } from './health.handlers.js';

describe('healthRoutes', () => {
  it('answers ok, as its contract says', async () => {
    const app = express();
    registerRoutes(app, healthRoutes);
    const { base, close } = await listen(app);

    const response = await fetch(`${base}/health`);
    const body: HealthResponse = healthSchema.parse(await response.json());
    close();

    expect(response.status).toBe(200);
    expect(body).toEqual({ status: 'ok' });
  });
});
