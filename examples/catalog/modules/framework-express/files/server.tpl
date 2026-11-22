import type { Server } from 'node:http';
import type { Express } from 'express';

// Express 5 hands a failed `listen` (a port another program holds) to this callback: ignoring it reports a server that
// is not there.
export function startServer(app: Express, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, (error) => {
      if (error === undefined) resolve(server);
      else reject(error);
    });
  });
}
