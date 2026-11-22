import { listen } from '../test/helpers/listen.js';
import { createApp } from './app.js';

describe('createApp', () => {
  let base: string;
  let close: () => void;

  beforeAll(async () => {
    ({ base, close } = await listen(createApp()));
  });

  afterAll(() => close());

  it('serves the health route', async () => {
    const response = await fetch(`${base}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers 404, as JSON, to a route that does not exist', async () => {
    const response = await fetch(`${base}/nothing-here`);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not Found' });
  });
});
