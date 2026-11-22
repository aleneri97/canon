# How to change core-quality

## A Biome rule

1. Edit modules/core-quality/blocks/biome-base.json (the block, not the biome.json of a project).
2. Rules go in linter.rules.<group>.<rule>: "error" | "warn" | "off".
3. If the rule has exceptions, use overrides with includes; do not turn it off entirely.

## A TypeScript flag

`tsconfig.json` is assembled from two blocks. `blocks/tsconfig-strict.json` is the
strictness every project gets, with or without a framework. `blocks/tsconfig-node.json`
(module resolution, `include`, `noEmit`) only arrives `unless` a scaffold exists: a
framework decides those itself, and canon only adds strictness on top of what it wrote.

## A script or a dependency in package.json

`package.json` is assembled from the `package-*.json` blocks. Scripts every project
needs go in `package-tooling.json`; `typecheck` for a project with no framework goes in
`package-node.json` (a framework brings its own); `test` comes from `testing-vitest`. Dependencies go in
`package-dev-dependencies.json`, marked `keepExisting`: if the scaffolder already pinned
a package (a framework may pin TypeScript), its version wins. The number always comes from
`versions.json`, never from the block. `package-cleanup.json` deletes what canon does not
want (`prettier`, with a `null`).

## What runs at creation

`module.json` declares three commands: `git init` (the `prepare` script runs
`lefthook install`, which fails outside a git repository), `pnpm install`, and a final
`biome check --write .`. That last one is not cosmetic: canon's strict `tsconfig` breaks
the code some schematics write until Biome rewrites their imports, so `create` fails if
it fails.

## Verify

    pnpm demo create test --dry-run
    pnpm test

## Before adding it

If the rule prevents a mistake that already happened to you, set it to "error". A warning that
nobody reads is noise for you and for the agent.
