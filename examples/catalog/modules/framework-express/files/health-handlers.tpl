import { z } from 'zod';
import { defineRoute } from '../common/route.js';

export const healthSchema = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthSchema>;

export const healthRoutes = [
  defineRoute(
    {
      method: 'get',
      path: '/health',
      operationId: 'Health.check',
      tags: ['Health'],
      responses: { 200: { description: 'The API is up', schema: healthSchema } },
    },
    (): HealthResponse => ({ status: 'ok' }),
  ),
];
