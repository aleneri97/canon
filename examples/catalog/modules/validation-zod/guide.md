# How to change validation-zod

## Add an environment variable

Add it to `schema` in `src/env.ts` (in the generated project, not here) and read it as
`env.NAME`. `parseEnv` fails at startup naming every bad variable. The version of Zod
comes from `versions.json` (`zodVersion`).

## What the project starts with

`src/env.ts` (seeded, so it is yours after creation), its test, and one line in
`src/index.ts` that re-exports `env` so Knip counts it as used.

## With a framework

Nothing here arrives: every entry is `unless: ["scaffold"]`.

## Verify

    pnpm demo create test --dry-run
    pnpm test
