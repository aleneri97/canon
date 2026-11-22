import type { Express, Request, Response } from 'express';
import { type ZodType, z } from 'zod';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type Contract = {
  method: Method;
  // Express syntax (`/notes/:id`): the OpenAPI document turns it into `/notes/{id}`.
  path: string;
  operationId: string;
  tags: string[];
  // The JSON body a client may send.
  request?: ZodType;
  responses: Record<number, { description: string; schema?: ZodType }>;
};

export type Route = { contract: Contract; handle: (request: Request, response: Response) => Promise<void> };

type Body<C extends Contract> = C['request'] extends ZodType ? z.output<C['request']> : undefined;

const successStatus = (contract: Contract): number =>
  Number(Object.keys(contract.responses).find((status) => status.startsWith('2')) ?? 200);

// A route states its contract once: the body is checked against it before the handler runs, and an OpenAPI module reads the
// contracts from the app, so the document cannot drift from the code.
export function defineRoute<const C extends Contract>(
  contract: C,
  handler: (input: { body: Body<C> }) => Promise<unknown> | unknown,
): Route {
  return {
    contract,
    async handle(request, response) {
      let body: unknown;
      if (contract.request !== undefined) {
        const parsed = contract.request.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: 'Invalid request', issues: z.flattenError(parsed.error) });
          return;
        }
        body = parsed.data;
      }
      response.status(successStatus(contract)).json(await handler({ body: body as Body<C> }));
    },
  };
}

// The contracts of what each app registered, kept apart from the app so it needs no property of its own.
const registered = new WeakMap<Express, Route[]>();

export function registerRoutes(app: Express, routes: Route[]): void {
  for (const route of routes) app[route.contract.method](route.contract.path, (request, response) => route.handle(request, response));
  registered.set(app, [...registeredRoutes(app), ...routes]);
}

export function registeredRoutes(app: Express): Route[] {
  return registered.get(app) ?? [];
}
