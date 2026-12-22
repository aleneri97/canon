# Commands

`canon <command> --help` and `canon help <command>` print the usage of one command; this page is the long version. The usage blocks and options below are the same text the CLI prints.

## Choosing the catalog

Every command reads a catalog: the `modules/`, `recipes/`, `versions.json` and `categories.json` that decide what a project receives. canon looks for it in this order and stops at the first one that exists:

1. `--catalog <folder>`, accepted by every command.
2. The `CANON_CATALOG` environment variable.
3. A catalog next to the engine, when the engine lives in the same repository as its modules. The npm package has none here: `canon init` makes one to point at.

A relative folder is read from the current directory. A folder with no `modules/` is an error that names it. `canon help` works with no catalog at all.

```
canon create my-app --catalog examples/catalog --recipe webapp
CANON_CATALOG=~/my-catalog canon matrix
```

## canon init

Copies the example catalog into a folder of yours, so there is something to create from and to edit.

```
canon init <folder>
```

The folder is created if it does not exist and has to be empty if it does.

It always copies the example: `--catalog` and `CANON_CATALOG` do not change what it copies.

```
canon init my-catalog
```

## canon create

Creates a project from a recipe or a list of modules, on top of what the official scaffolder writes.

```
canon create <name> [--recipe <id>] [--dry-run]
canon create <name> --modules a,b,c [--rigor <level>] [--topology <topology>] [--dry-run]
```

In a terminal, without --recipe or --modules, it opens the board to choose from.

core-quality and the modules marked automatic are always added.

| Option | What it does |
|---|---|
| `--dry-run` | shows what would change without writing |
| `--recipe <id>` | the recipe to create from (default: default) |
| `--modules <a,b,c>` | the modules to install, instead of a recipe |
| `--rigor <level>` | experiment (default) or production |
| `--topology <topology>` | single-app (default) or monorepo |

Example:

```
canon create my-app --recipe default
```

**What it needs.** `git`, `pnpm` and the network. The machine tools the chosen modules declare (pnpm, Gitleaks, a code graph…) are checked before anything is written; in a terminal you are offered the install command for a missing one.

**What it does.** If a module declares a scaffolder (`create-vite`, `nest new`…), it runs first, with no prompts, and canon's files are applied on top of what it wrote. Then each module's commands run by stage, `.canon.json` is written (the modules, the answers and the versions used) and the first commit is made. If the scaffolder fails, it runs once more from an empty folder; a second failure stops and names the command.

**If it stops halfway,** the half-made folder stays, and it has no `.canon.json`, so canon does not take it for a project: delete it and start again.

**Versions.** Nothing is installed at a number written in a template. Each module's packages come from `versions.json`, and `create` picks versions every chosen module accepts. When the catalog's versions were last checked long ago, it says so before writing anything.

## canon update

Re-applies the catalog to the project in this folder.

```
canon update [--dry-run]
```

A managed file is rewritten, and your version is kept next to it as .canon-bak. A seeded file is never touched.

| Option | What it does |
|---|---|
| `--dry-run` | shows what would change without writing |

Example:

```
canon update --dry-run
```

**State of this command.** It works and is tested, but `create` is where the work goes. A project made before a catalog change that renamed a module can fail with `MODULE_UNKNOWN`: it fails loudly and drops nothing. `update` reuses the answers stored in `.canon.json`, version numbers included.

## canon why

Says where a file of this project came from and whether you can edit it.

```
canon why <file> [--history]
```

| Option | What it does |
|---|---|
| `--history` | lists every status transition instead of only the last |

Example:

```
canon why biome.json
```

For a file canon placed, the answer says which module placed it and why, in which mode (`seeded`, `merged`, `managed`, `linked`; see [architecture](architecture.md)) and so whether editing it by hand is safe. A file several modules contribute to (`biome.json`, `.gitignore`) lists each of them, with its reason and status. For any other file it says the file is entirely yours. With `--history` it also lists every status change of that module.

## canon status

Lists what canon controls in this project.

```
canon status
```

Example:

```
canon status
```

## canon doctor

Checks again the machine tools this project expects, or measures what agent tools cost.

```
canon doctor
canon doctor --usage [--days <n>]
```

| Option | What it does |
|---|---|
| `--usage` | measures the fixed cost and the real calls of each agent tool |
| `--days <n>` | how far back to count calls (default 30) |

Example:

```
canon doctor
```

`canon doctor` runs in a project made by canon (it needs the `.canon.json` there) and only checks and reports: it installs nothing. `--usage` reads the Claude Code transcripts under `~/.claude/projects` and reports, per agent tool, the fixed cost of its definitions and its real calls.

## canon outdated

Compares this project's package versions with the ones the catalog would install today.

```
canon outdated
```

It reads each package.json and the catalog, and needs no network.

Example:

```
canon outdated
```

## canon catalog

Guided add, remove or modify of the catalog: modules, files, categories, recipes and matrix cases.

```
canon catalog
```

It needs a terminal and writes into the catalog folder, so read the diff in git afterwards.

Example:

```
canon catalog --catalog ./my-catalog
```

This is the command that edits the catalog for you: it asks piece by piece and writes the module, its `guide.md`, the `versions.json` entry and the categories it needs, then lists what it wrote. Nothing it writes is committed; review `git diff`. The contract of each thing it writes is in [catalog format](catalog-format.md).

## canon refresh

Resolves every channel of versions.json against its source and shows the diff.

```
canon refresh [--write] [--only <package>]
canon refresh --verify [--majors] [--jobs <n>] [--dry-run]
```

Without --write nothing is written. With --verify each change is tried on a copy of the catalog first.

| Option | What it does |
|---|---|
| `--write` | applies the changes without asking |
| `--verify` | tries each change on a copy of the catalog, applies the ones that pass and holds the ones that do not |
| `--majors` | also tries the packages whose major version changed |
| `--dry-run` | shows what would change without writing |
| `--jobs <n>` | cases that run at the same time (default 3) |
| `--only <name>` | only that module (matrix) or that package (refresh) |

Example:

```
canon refresh --verify
```

**Channels.** `versions.json` declares a channel per package (`latest-stable`, `latest-minor`, `lts-active`, `pinned`…) and the number it resolved to. `refresh` re-resolves the channels and prints the diff; `--write` applies it. It never proposes a release younger than pnpm's minimum release age. See [versions](guides/versions.md).

**`--verify`.** Creates the cases each change can break, runs `verify` in them on a copy of the catalog, applies what passes, and for a package that breaks a case it tries the newest older release that passes and holds the broken one with the error as the reason.

## canon hold

Keeps a package at its version until another one ships.

```
canon hold <package> --until <version> --reason "<why>"
canon hold <package> --release
```

| Option | What it does |
|---|---|
| `--until <version>` | the version the hold waits for |
| `--reason <why>` | why the version is held |
| `--release` | lifts the hold |

Example:

```
canon hold pnpm --until 13.1 --reason "13.0 changes the store layout"
```

A hold written by a person carries the reason. One that `refresh --verify` wrote carries `"broken": true`; the next `--verify` tries again by itself once the channel offers a newer version.

## canon matrix

Creates a project per module and known pair, runs verify in each, and records the evidence.

```
canon matrix [--only <module> | --ids a,b] [--changed] [--jobs <n>] [--keep]
canon matrix --live [--only <module>]
```

The result of each case is stored in matrix-results.json, next to the catalog.

| Option | What it does |
|---|---|
| `--only <name>` | only that module (matrix) or that package (refresh) |
| `--ids <a,b>` | exactly those cases, by the ids matrix prints |
| `--jobs <n>` | cases that run at the same time (default 3) |
| `--keep` | keeps the projects of the cases that passed |
| `--live` | runs the proofs against real accounts, for the modules whose variables are set |
| `--changed` | only the cases that failed, never ran or were built from something that changed |

Example:

```
canon matrix --only core-quality
```

**What a case is.** One project per base recipe, one per option of each category (with it and, for a category that arrives activated, without it), one per pair and per extra listed in `matrix.json`, and, in a monorepo, every web framework with every API framework. Each is created, then `verify` and the module's `proof` run in it.

**Evidence.** The result of each case is stored with a fingerprint of what the case is built from: the module files that reach the project, the versions, and the declarations of the engine that `create` runs. `--changed` runs only the cases whose fingerprint moved. `canon catalog` counts a module as proven by this evidence. The file is per catalog; a catalog that does not carry the engine's git history simply reruns a case whose fingerprint moved.

**Rules.** Never run two matrices at once, and do not start a project's dev server or database meanwhile: cases use fixed ports. `--live` is separate: it reads the environment variables a module's `live` block names, one module at a time, and writes dates and results (never a value) to `live-results.json`.

## canon help

Shows the commands, or the usage of one.

```
canon help [<command>]
```

Example:

```
canon help create
```
