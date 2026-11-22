# contracts-zod

`packages/contracts` holds the Zod schemas both apps share: the API validates requests with them and the web
imports the same schemas and types. It compiles to `dist/` (Node refuses to strip types inside `node_modules`), so `pnpm install` builds it (`prepare`) and the root `typecheck` and `test` rebuild it first.

## Modify

- Add a schema in `packages/contracts/src/` and export it from `src/index.ts`. Never copy it into an app.
- After a change, `pnpm run build:contracts` (or any root `typecheck`) refreshes `dist/`.
