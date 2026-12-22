# Contributing to canon

Thanks for taking an interest. canon is maintained by one person, so the most useful contributions are small, focused and easy to review.

## Before you start

- **Open an issue first** for anything bigger than a typo or a clear bug fix. It saves you building something that does not fit.
- **Know which side of the line you are on.** This repository is the *engine* and a small *example catalog*. The engine reads a catalog and never carries what a generated project receives. If your change only matters for your own conventions (a module for your stack, your agent rules), it belongs in your own catalog, not here. If a change to the engine seems needed only because of one module, say so in the issue: it usually means the format should grow, not that the engine needs a special case.
- **Security problems** go to [SECURITY.md](SECURITY.md), not to an issue.

## Setup

You need Node 22.18 or later, `git` and `pnpm`. The engine has no dependencies, and a clone runs from its sources with no build step; only the npm package is compiled.

```bash
git clone https://github.com/aleneri97/canon.git
cd canon
pnpm install        # development tools only: typescript, @types/node and Biome, pinned
```

## The checks

```bash
pnpm run test:engine     # the engine's tests, against examples/catalog
pnpm run typecheck       # tsc, nothing is emitted
pnpm exec biome ci .     # format and lint
pnpm run test:package    # packs the npm package, installs it in a temporary folder and uses it
```

Biome is a development dependency pinned to an exact version, which is also the one `biome.json` names in its `$schema`, so `pnpm install` gives you the same Biome that CI runs. Bump the two together. CI runs these same four checks.

A change that can alter what a project receives should also pass the example catalog's matrix, which creates a project per module and runs `verify` in each (a few minutes, needs the network):

```bash
node packages/cli/src/canon.ts matrix --catalog examples/catalog
```

## Rules for code

These are the rules the codebase follows; [AGENTS.md](AGENTS.md) has them in full, written for coding agents.

- **English everywhere:** identifiers, comments, messages, documentation and file names.
- **No loose literals.** Text a person reads lives in `packages/cli/src/messages.ts`. Values the code compares or sends (file names, error codes, flags, keys, states, environment variable names) live in `constants.ts`.
- **Almost no comments.** The code must explain itself. A comment is for the *why*: a non-obvious decision, an external constraint or a temporary workaround.
- **No `any`, no `enum`, no `namespace`.** Node runs the TypeScript directly and rejects the last two.
- **Nothing writes to disk outside `engine.ts`**, and every path that comes from a catalog goes through `safeJoin`.
- **No dependencies.** The engine runs with nothing installed, and the only packages are development tools (`typescript`, `@types/node`, Biome). Each one is a long-term maintenance decision and the project exists to handle those decisions well: do not add one without agreeing it in an issue.
- **No hand-written version numbers** in a template or module: ask `versions.json` for it.
- **Reuse before you write.** Look for something that already does 70% of it.

A behavior change has a test. A changed contract (the format of a catalog, a command or an option) has its documentation updated in the same pull request: [docs/commands.md](docs/commands.md) has a test that keeps it in step with the help.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`. Write the subject for someone reading the history, in the imperative.
- One coherent change per pull request. Do not reformat or "improve" code you did not need to touch.
- Fill in the pull request template. If a check does not pass and you do not know why, say so; do not disable the check.

## Proposing a module for the example catalog

The example is small on purpose. It shows how a catalog works; it is not a recommended stack. A module is accepted when it teaches something the others do not (slots, a scaffolder, command stages, a machine tool, a condition…), has a `guide.md`, names no person or private project, and `canon matrix --catalog examples/catalog` passes with it. Use the *Module for the example catalog* issue template first.

## Releasing (maintainer)

Set the version in `package.json` and `packages/cli/package.json`, move the changelog entries under it and push a tag `v<version>`. The [release workflow](.github/workflows/release.yml) checks the tag against the version, runs the checks and publishes to npm with trusted publishing, with no token stored. A version npm already has is left as it is.

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE), like the rest of the project. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
