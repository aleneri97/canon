# How to change framework-react-vite

## What it is

The official `create-vite` (template `react-ts`) generates the base and canon puts its layer on top: Biome instead of oxlint,
canon's strict TypeScript flags, Vitest with jsdom and Testing Library, and two skeletons other modules fill. canon keeps no React
template.

## Change what the menu depends on

1. Edit `provides` in `modules/framework-react-vite/module.json`. `framework:react` opens the React categories, `spa` the ones that
   only make sense without a server (routing), `ui` everything every web framework shares.
2. Removing a capability leaves what asks for it without options: run `pnpm catalog` → Remove to see the impact first.

## Change what it generates

- `files/main.tpl` and `files/vite-config.tpl` are skeletons. A module adds to them with a `slots` entry for the same path and a
  block that opens each section with `canon:fill <slot>` (contract in `docs/catalog-flow.md`, "Slots").
- `blocks/package-react.json`, `blocks/tsconfig-*.json` and `blocks/biome-react.json` are merged into the scaffold's files.
- The scaffold command and the files it writes that canon removes live in `module.json` (`scaffold`, `remove`). Its version is
  `createViteVersion` in `versions.json`; Vite, React and the Vite plugin are whatever that version installs.

## Verify

    pnpm test
    node packages/cli/src/canon.ts create demo --modules framework-react-vite   # from sandbox/
    pnpm run verify                                                             # inside demo
    node packages/cli/src/canon.ts matrix --only framework-react-vite
