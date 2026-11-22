import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { startServer } from './server.js';

describe('startServer', () => {
  it('listens on a free port', async () => {
    const server = await startServer(express(), 0);

    expect(server.listening).toBe(true);
    server.close();
  });

  it('fails on a port another program holds, instead of saying it listens', async () => {
    const holder = createServer().listen(0);
    await once(holder, 'listening');
    const address = holder.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    await expect(startServer(express(), port)).rejects.toThrow(/EADDRINUSE/);
    holder.close();
  });
});
