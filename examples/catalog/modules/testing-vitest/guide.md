# How to change testing-vitest

## The test command or the runner's version

`blocks/package-vitest.json` holds the `test` script and the `vitest` dependency. The
number comes from `versions.json` (`vitestVersion`); change it with `canon refresh` or
`canon hold vitest`, never in the block.

## Vitest configuration

A project without a config file runs on Vitest's defaults, which is enough for pure
TypeScript. If every project needs a setting, add a `vitest.config.ts` template to
`files/` and declare it in `module.json` as a `managed` file.

## With a framework

Nothing here arrives: every entry is `unless: ["scaffold"]`. A foundation with a scaffold carries
its own runner (`framework-react-vite` does); canon does not override it.

## Verify

    pnpm demo create test --dry-run
    pnpm test
