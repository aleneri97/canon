# How to change framework-express

Express has no scaffolder worth running, so this module writes the whole base: `src/main.ts`, `src/app.ts`, a health
route, a tiny `defineRoute` helper, and the Vitest setup. It is a `foundation` with `app: "api"`: in a monorepo it lands
in `apps/api`.

## What other modules can change

`src/main.ts` and `src/app.ts` are skeletons with slots (`instrument`, `imports`, `shutdown` in `main.ts`; `middleware`,
`routes`, `setup` in `app.ts`). A module fills a slot with a block declared with `assemble: "slots"` instead of editing
the file, so two modules that both add a line never overwrite each other. See *Slots* in
[the catalog format](../../../../docs/catalog-format.md#slots).

## Change it

- **A route:** a route file is `*.handlers.ts`, an array of routes made by `defineRoute(contract, handler)` from
  `src/common/route.ts`. The contract (method, path, tags, the Zod schema of the body, the responses) is stated once and
  validates the body before the handler runs.
- **Middleware:** add it from another module through the `middleware` slot; keep `setup` before the 404 and the error
  handler, which must be last.
- **The port:** it is read in `src/env.ts` (from `validation-zod`), the one place it is set.
- **A dependency:** edit `blocks/package-express.json` and ask `versions.json` for the number (`{{expressVersion}}`).
  Add the package to `versions.json` first if it is not there.

## Verify

    canon create test --catalog <catalog> --modules core-quality,framework-express
    cd test && pnpm run verify
