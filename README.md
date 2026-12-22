# canon

A command-line tool that creates projects from a catalog of your own conventions, so the next project is born already knowing what the last one taught you.

![canon creates a project from a catalog and its checks pass](docs/assets/canon-demo.gif)

You learn something in a project: a rule your AI agents need, a stricter compiler flag, a guardrail that would have saved you a bug. Usually that stays in the project where it happened. canon gives it a place to live:

```
I learn something in a project
   ↓
I change the module, the template or the version in my catalog
   ↓
The next project I create already has it
```

## What it is, and what it is not

canon has two parts that are kept apart on purpose.

- **The engine** (this repository, `packages/cli`, published to npm as [`canon-cli`](https://www.npmjs.com/package/canon-cli)) is a program with no dependencies. It creates projects, checks versions and tests your catalog.
- **The catalog** is a folder of data: modules, recipes and a versions file. It is where your conventions live. **canon ships a small example catalog, not a recommended stack.** You write your own, or start from the example.

canon does not own any framework's scaffold. The official CLI generates it (`create-vite`, `nest new`), and canon owns the layer on top: configuration, scripts, hooks, CI, documentation, agent rules and versions. [Why](docs/adr/0001-what-canon-owns.md).

## Try it

Requires Node 22.18 or later, plus `git` and `pnpm`. [Gitleaks](https://github.com/gitleaks/gitleaks#installing) is optional: with it, every commit is scanned for secrets; without it, the hook warns and the commit goes on.

```bash
npx canon-cli init my-catalog      # copies the example catalog, to make it yours
npx canon-cli create my-app --catalog my-catalog --recipe webapp
```

Without `--recipe`, `create` opens a board to choose from. To install it, run `npm install -g canon-cli`: the command is then `canon`, as in the rest of this page.

That creates a React app with Vite and Tailwind in `my-app`, on top of what `create-vite` writes: Biome, strict TypeScript, Lefthook, Knip, a CI workflow, `AGENTS.md` for your coding agents, and a `verify` script that runs them all.

```bash
cd my-app
pnpm run verify
canon why biome.json --catalog ../my-catalog
```

### From a clone

To work on canon itself, or to run it from its sources: Node runs the TypeScript directly, so there is nothing to install or build.

```bash
git clone https://github.com/aleneri97/canon.git
cd canon
mkdir -p sandbox && cd sandbox
node ../packages/cli/src/canon.ts create my-app --catalog ../examples/catalog --recipe webapp
```

Other recipes of the example are `api` (Express) and `default` (both, as a monorepo).

In a clone, `canon` stands for `node packages/cli/src/canon.ts`.

## Your own catalog

```bash
canon init ~/my-catalog
export CANON_CATALOG=~/my-catalog
canon catalog      # guided: add, remove or modify modules, recipes and cases
canon matrix       # create a project per module and pair, and run verify in each
```

`--catalog <folder>` does the same for one command. The format is in [docs/catalog-format.md](docs/catalog-format.md), and the example is a working reference: open [`modules/core-quality`](examples/catalog/modules/core-quality) first.

## How it works

```
packages/cli/     the engine
examples/catalog/ a small catalog that works
docs/             architecture, the catalog format, commands
```

A module is a folder: a `module.json` that says what it provides, what it requires and which files it places, templates for standalone files and blocks for files several modules contribute to (an `AGENTS.md` assembled from small rule files, a `package.json` assembled from scripts). Each file declares who owns it afterwards: `seeded` (yours), `merged`, or `managed` (canon regenerates it). No template writes a version number: versions live in one file, by channel, and `canon refresh` re-resolves them. A module is `trial` until you approve it, and `canon catalog` will not approve one without evidence from `canon matrix`. [Architecture](docs/architecture.md).

## Commands

| Command | What it does |
|---|---|
| `canon init <folder>` | copies the example catalog into a folder of yours |
| `canon create <name>` | creates a project from a recipe, a list of modules, or the board |
| `canon why <file>` | says where a file came from and whether you can edit it |
| `canon status` | lists what canon controls in the project |
| `canon outdated` | compares the project's versions with what the catalog would install today |
| `canon doctor` | checks again the machine tools the project expects |
| `canon update` | re-applies the catalog to the project |
| `canon catalog` | guided editing of the catalog |
| `canon matrix` | creates a project per module and known pair, runs `verify` in each |
| `canon refresh` | resolves the versions file against its sources |
| `canon hold <package>` | keeps a package at its version until another ships |

`canon help <command>` shows the usage of one; [docs/commands.md](docs/commands.md) is the reference.

## Status

Version 0.2, built by one person for their own projects and now public. `create` is the focus and is tested: `canon matrix` creates and verifies a project for every module and pair of the example catalog. `canon update` works but has had much less care. The modules of the example keep the status they had where they came from, and evidence is per machine: run `canon matrix --catalog examples/catalog` to produce yours. Expect rough edges, and expect the catalog format to change before 1.0.

canon runs the commands a catalog declares, so use catalogs you wrote or have read. See [SECURITY.md](SECURITY.md).

## Contributing

Issues and pull requests are welcome; read [CONTRIBUTING.md](CONTRIBUTING.md) first. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE).

The projects canon creates belong to whoever creates them. What the example catalog writes into a project can be used under any license, with no need to keep canon's copyright notice. Other catalogs set their own terms.
