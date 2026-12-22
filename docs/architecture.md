# Architecture

canon is two things kept apart on purpose: an **engine**, which is a command-line program, and a **catalog**, which is data. The engine decides how a project is built. The catalog decides what is in it.

```mermaid
flowchart LR
    subgraph Engine["Engine: packages/cli"]
        CLI["canon create / update / matrix ..."]
    end
    subgraph Catalog["Catalog: a folder"]
        MOD["modules/"]
        REC["recipes/"]
        VER["versions.json"]
        CAT["categories.json"]
    end
    SCAF["Official scaffolder<br/>create-vite, nest new ..."]
    PROJ["Your project"]
    CLI -- "reads" --> Catalog
    CLI -- "runs" --> SCAF
    SCAF --> PROJ
    CLI -- "applies the catalog on top" --> PROJ
```

Nothing in `packages/cli` reaches a generated project. Everything a project receives is in the catalog. If adding a module forces a change in the engine, the abstraction is wrong: that is a bug to report, not a special case to add.

## What canon owns

canon does not own any framework's scaffold. The official CLI generates the base, and it stays up to date for free. canon owns the layer on top.

| Layer | Owner |
|---|---|
| Framework scaffold | The official CLI: `create-vite`, `nest new` |
| Package versions | The catalog, in `versions.json`, by channel |
| Quality configuration | The catalog |
| Scripts and command contract | The catalog |
| Hooks, CI, guardrails | The catalog |
| Documentation and agent rules | The catalog |
| Product code | Nobody: it is a seed, and the project's author owns it from then on |

As a consequence, creating is applying the catalog onto an empty folder. See [ADR 0001](adr/0001-what-canon-owns.md) for why.

## How a project is created

```mermaid
flowchart TD
    A["canon create name"] --> B["Resolve the catalog root"]
    B --> C["Select modules: a recipe, a list, or the board"]
    C --> D["Check the machine tools the modules declare"]
    D --> E["Choose versions every module accepts"]
    E --> F["Run the scaffolder, if a module declares one"]
    F --> G["Build every file on top of what is on disk"]
    G --> H["Write the files"]
    H --> I["Run the modules' commands, by stage"]
    I --> J["Write .canon.json"]
    J --> K["First commit"]
```

1. **The catalog root** comes from `--catalog`, then `CANON_CATALOG`, then a catalog next to the engine.
2. **The selection** is a recipe, a list given with `--modules`, or what a person picks on the board. The engine adds `core-quality` and the modules marked `auto` whose requirements are met, then checks that every capability a module requires is provided by another, and that no two modules conflict.
3. **Machine tools** (a package manager, a secret scanner, a code graph) are programs on the machine, not in the project. They are checked before anything is written; in a terminal a missing one is offered with its install command.
4. **Versions** come from `versions.json`. A module can bound a package it does not choose (a framework bounds TypeScript), so the engine picks the highest version every chosen module accepts.
5. **The scaffolder**, if a foundation module declares one, runs first with no prompts. If it fails it runs once more from an empty folder.
6. **Files** are built from templates and blocks. Files that are JSON or lines start from what the scaffolder wrote, so a framework's pins survive.
7. **Commands** run in four stages (`setup`, `generate`, `derive`, `finish`), not in the order of the recipe.
8. **`.canon.json`** records the modules, the answers, the versions used and a hash of each file, so a later command can tell what a person changed.

Two projects created on the same day from the same catalog are identical: nothing is read from the network except by the scaffolder and the package manager.

## The four modes

Every file a module places declares who owns it afterwards.

| Mode | Meaning | Examples |
|---|---|---|
| `seeded` | Written once; the project owns it from then on and canon never touches it again | `README.md`, `src/` |
| `merged` | A list where order does not matter; canon adds its entries and keeps yours | `.gitignore`, the scripts of `package.json` |
| `managed` | Configuration canon must be able to change for everyone; a later `canon update` regenerates it and keeps your version as `.canon-bak` | `biome.json`, `AGENTS.md` |
| `linked` | The content lives in a package and the file only points to it. Declared, not implemented yet | |

`canon why <file>` tells you which module placed a file and in which mode.

## Modules, recipes and the menu

A **module** is one folder with a `module.json`, templates and blocks. It declares what it **provides** and what it **requires** as capabilities (`framework:react`, `ui`, `quality`), so modules do not name each other: a styling library requires `ui` and works with any framework that provides it.

A **category** is a group of alternatives in the menu (the web framework, the license). A **recipe** is a saved combination of modules. Both are data. The full contract is in [catalog format](catalog-format.md).

## Evidence

A module starts as `trial`. It becomes `approved` after a real `canon create` with it passes `verify`. `canon matrix` is how that evidence is produced: it creates a project for each module and for each known pair, runs `verify` in each, and stores the result with a fingerprint of what the case is built from. The matrix is the reason a catalog can grow without anyone testing combinations by hand.

## Guarantees of the engine

- **No dependencies, and no build step to develop.** A clone runs with Node 22.18 or later, which runs TypeScript directly. The npm package is the one place it is compiled, because Node does not run TypeScript under `node_modules`; it also carries the sources, which `canon matrix` reads to fingerprint the engine, and the example catalog. The only packages in `package.json` are development tools: the type checker and Biome.
- **One door to the disk.** Nothing writes outside `engine.ts`.
- **Paths from a module cannot escape the project.** Every path that comes from a catalog goes through `safeJoin`.
- **What a command can see is limited.** Every program canon runs (scaffolders, installs, tests) gets an allow-listed environment: a token exported in your shell for something else does not reach the install scripts of hundreds of packages. To pass another variable, name it in `CANON_PASS_ENV`.
- **Processes stop together.** `canon matrix` and `canon refresh --verify` run each program in a group of its own, and when a case ends or times out everything it started is stopped.
- **Input is validated when read.** `versions.json` and every module and recipe are checked as they are loaded, and the error names the entry. What a registry answers is checked too.

## Trust

A catalog is code you run. A module can declare commands, a scaffolder and files, and `canon create` executes them. Use catalogs you wrote or have read, as you would a `postinstall` script. canon validates the shape of a catalog; it cannot tell you whether its author is trustworthy.
