import express from 'express';
import { z } from 'zod';
import { listen } from '../../test/helpers/listen.js';
import { defineRoute, registerRoutes, registeredRoutes } from './route.js';

const create = defineRoute(
  {
    method: 'post',
    path: '/things',
    operationId: 'Things.create',
    tags: ['Things'],
    request: z.object({ name: z.string().min(1) }),
    responses: { 201: { description: 'Created' } },
  },
  ({ body }) => ({ created: body.name }),
);

describe('defineRoute', () => {
  let base: string;
  let close: () => void;
  const app = express().use(express.json());
  registerRoutes(app, [create]);

  beforeAll(async () => {
    ({ base, close } = await listen(app));
  });

  afterAll(() => close());

  const post = (body: unknown): Promise<Response> =>
    fetch(`${base}/things`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('answers the status its contract names, with what the handler returns', async () => {
    const response = await post({ name: 'a thing' });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ created: 'a thing' });
  });

  it('answers 400 naming the failing field, and never reaches the handler', async () => {
    const response = await post({ name: '' });

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('name');
  });

  it('keeps the contracts of what was registered, for the OpenAPI document', () => {
    expect(registeredRoutes(app).map((route) => route.contract.operationId)).toEqual(['Things.create']);
  });
});
