# canon-cli

`canon` creates projects from a catalog of your own conventions, so the next project is born already knowing what the last one taught you.

A catalog is a folder of modules, recipes and versions that you own. canon does not own any framework's scaffold: the official CLI generates it (`create-vite`, `nest new`), and canon adds the layer on top: configuration, scripts, hooks, CI, documentation, agent rules and versions.

![canon creates a project from a catalog and its checks pass](https://raw.githubusercontent.com/aleneri97/canon/main/docs/assets/canon-demo.gif)

## Start

Requires Node 22.18 or later, `git` and `pnpm`. [Gitleaks](https://github.com/gitleaks/gitleaks#installing) is optional: with it, every commit is scanned for secrets; without it, the hook warns and the commit goes on.

```bash
npx canon-cli init my-catalog
npx canon-cli create my-app --catalog my-catalog --recipe webapp
cd my-app && pnpm run verify
```

Without `--recipe`, `create` opens a board to choose from. To install it, run `npm install -g canon-cli`: the command is then `canon`.

`init` copies a small example catalog. It shows how a catalog works; it is not a recommended stack. The example has three recipes: `webapp` (React with Vite), `api` (Express) and `default` (both, as a monorepo).

## Your catalog

```bash
export CANON_CATALOG=~/my-catalog
canon catalog      # guided: add, remove or modify modules, recipes and cases
canon matrix       # create a project per module and pair, and run verify in each
```

canon runs the commands a catalog declares, so use catalogs you wrote or have read ([security](https://github.com/aleneri97/canon/blob/main/SECURITY.md)).

## Documentation

- [Commands](https://github.com/aleneri97/canon/blob/main/docs/commands.md)
- [Catalog format](https://github.com/aleneri97/canon/blob/main/docs/catalog-format.md)
- [Architecture](https://github.com/aleneri97/canon/blob/main/docs/architecture.md)
- [Changelog](https://github.com/aleneri97/canon/blob/main/CHANGELOG.md)

Anything before 1.0 may change, the catalog format included. [MIT](https://github.com/aleneri97/canon/blob/main/LICENSE).
