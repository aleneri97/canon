# Catalog format

A catalog is a folder of data. The engine reads it and never contains what a generated project receives, so changing what projects get means editing files here, not TypeScript. [`examples/catalog`](../examples/catalog) is a small catalog that works: open it next to this page.

```
my-catalog/
├── categories.json     the menu: categories, their order and area, and the catalog's defaults
├── versions.json       the version of each package and tool, declared by channel
├── matrix.json         optional: cases the matrix must cover besides the ones it derives
├── recipes/
│   └── <id>.json       saved combinations of modules
└── modules/
    └── <id>/           one menu option = one folder
        ├── module.json   what it is, what it requires, which files it places and in which mode
        ├── guide.md      how to change it (shown under "Modify" by `canon catalog`)
        ├── files/        standalone templates, one per generated file
        └── blocks/       fragments joined into a single file
```

Point canon at it with `--catalog <folder>` or `CANON_CATALOG` (see [commands](commands.md#choosing-the-catalog)).

## Naming

| What | Rule | Examples |
|---|---|---|
| Module id | `<category>-<option>`, kebab-case. The folder has the same name | `styling-tailwind`, `license-mit` |
| Category id | kebab-case, in English | `framework-web`, `license` |
| Capability of a choice | `<dimension>:<value>` | `framework:react`, `license:mit`, `rigor:production` |
| Capability of a fact | one word | `ui`, `api`, `quality` |
| Template | the real file name plus `.tpl` | `files/lefthook.tpl` |
| Block | `blocks/<topic>.<ext>`, no number: the order comes from `module.json` | `blocks/precedence.md` |

Templates end in `.tpl` for a mechanical reason: a file called `.gitignore` inside `files/` would be read by git as rules for the catalog's own repository. The real name of the generated file is the `path` that `module.json` declares.

## Variables

Templates and blocks write `{{like_this}}`. The renderer is deliberately plain: no conditionals and no loops. When something needs logic, it goes in the module (a block with a condition, a second file with another condition).

| Variable | Value |
|---|---|
| `projectName`, `locale`, `rigor` | what was asked when creating |
| `year`, `today`, `licenseHolder` | the current year and date; the git user name, or the project name when git has none |
| `indentStyle`, `indentSize` | `space` and `2` |
| `appName`, `appDir` | the app a file lands in; in a single app `appName` is the project name and `appDir` is empty |
| `packageManager`, `packageManagerVersion`, `nodeVersion` | from `versions.json` |
| every `templateValue` in `versions.json` | the resolved version of that package, for example `{{biomeVersion}}` |

**No template or module writes a version number.** It asks `versions.json` for it, so a version changes in one place. If a template needs a version that is not there, add it to `versions.json` with its channel.

## categories.json

```json
{
  "defaults": { "locale": "en-US" },
  "categories": [
    { "id": "framework-web", "title": "Web framework", "area": "web", "order": 10, "pivot": true, "preselected": true },
    { "id": "styling", "title": "Styling", "area": "web", "order": 20, "preselected": true, "requires": ["ui"] }
  ]
}
```

- `defaults.locale` is the locale the menu recommends and `--recipe` uses (`en-US` or `es-MX`). A catalog that sets none gets `en-US`: the engine assumes no taste of its own.
- A category has `id`, `title`, `area` (`web`, `api`, `agents`, `ops` or `project`), `order` and `preselected` (whether the board offers it already chosen). `pivot: true` marks the choice a board is built around (the framework). `requires` and `requiresAny` show the category only when a capability exists, so a project without a UI is never asked for a styling library.
- A category is never rejected; it is retired with `retired: { at, reason, replacedBy? }`, and then it leaves the menu.

## A module

`module.json` field by field:

| Field | Required | What it is |
|---|---|---|
| `id` | yes | The same as the folder name |
| `kind` | yes | `core` (every project), `foundation` (a framework or app base), `addon`, or `machine` (a program that lives on the machine, not in the project) |
| `status`, `history` | yes | `trial`, `approved` or `rejected`, and every transition in order (see [Lifecycle](#lifecycle)). `history` may be `[]` but must exist |
| `reason` | yes | Why the module exists. `canon why` returns it |
| `provides`, `requires`, `conflicts` | yes, may be `[]` | Capabilities it adds, capabilities it needs before it applies, and capabilities it does not coexist with |
| `reviewedAt`, `reviewEvery`, `watch` | yes (`watch` may be `[]`) | When it was last reviewed, how often to review it, and the things worth looking at again |
| `category`, `label` | to appear in the menu | The category id and the text shown. A module with neither is not offered; it only enters through `auto` or a recipe |
| `bestFor` | if it competes | When to choose it, in one line |
| `order` | no | Its place among the options of its category |
| `recommended` | no | `true`, or a list of capabilities it is recommended for. A `trial` module is never recommended |
| `requiresAny` | no | At least one of these capabilities. `requires` is "all of these" |
| `auto` | no | `true`: not a menu option; it enters by itself when its `requires` is met |
| `variants`, `packages` | no | Packages to install, by framework if needed, **without** a version |
| `alsoInstalls` | no | Packages a scaffolder installs that have no entry of their own, each at a template version |
| `files` | no | Files it places (see [files](#the-files-contract)). A module that only installs packages has none |
| `scaffold`, `scaffoldArgs` | `foundation` only, optional | The official CLI that generates the base, and arguments other modules add to it |
| `commands`, `remove`, `proof`, `live` | no | Programs run after the files are written; scaffolder files to delete; checks the matrix runs beyond `verify`; checks against real accounts |
| `machine` | required for `kind: "machine"`, forbidden otherwise | `{ bin, check, scope, install?, upgrade?, setup?, expects? }`: the program to look for and how to install it |
| `app` | `foundation` only | `web`, `api` or `docs`: in a monorepo the module is an app and lives in `apps/<app>` |
| `exclusive` | no | The name of a host resource its tooling takes (a fixed port); the matrix runs cases sharing it one at a time |
| `reconsiderWhen` | no | When a rejected module is worth another look |

`scaffoldArgs`, `commands` and `remove` take the same conditions as files (`requires`, `requiresAny`, `unless`). A `commands` entry also takes `stage` and `at: "root"`.

The engine validates every module when it is read and the error names the field. `canon create` also refuses a selection whose capabilities nobody provides (`MODULE_UNSATISFIED`) or whose modules conflict.

### Lifecycle

A module is `trial` while it is being tried: the menu shows it, never pre-selected. It becomes `approved` once a real `canon create` with it has passed `verify`, and `canon catalog` will not approve it without evidence from `canon matrix`. It is `rejected` when it was tried or evaluated and discarded: it leaves the menu, but `canon why` keeps explaining it in the projects that already used it.

Every change is **appended** to `history`, never overwritten:

```json
"history": [
  { "to": "trial", "at": "2026-01-10", "by": "ada" },
  { "to": "rejected", "at": "2026-03-02", "by": "ada", "reason": "no release in 14 months; replaced by charts-chartjs" }
]
```

`reason` is required when `to` is `rejected`. `context` (a free `{ version, stack, project }`) is optional. `canon why <file>` shows the last transition and a count; `--history` lists them all.

## The files contract

Each entry of `files` declares exactly one origin:

| Origin | What it is |
|---|---|
| `template` | A template from `files/`, one generated file |
| `blocks` | Fragments from `blocks/` joined into one file |
| `sameAs` | The content of another file in the project |

and these fields, all optional except `path` and `mode`:

| Field | What it decides |
|---|---|
| `mode` | Who owns the file afterwards. See [the four modes](architecture.md#the-four-modes) |
| `requires`, `requiresAny`, `unless` | When the file arrives. Without them it always does. `unless` is the opposite of `requires` |
| `assemble` | With `blocks`: `markdown` (the default, with `canon:block` markers), `json` (objects merge, arrays add up without repeats, `null` deletes a key, any other value is replaced by the later one), `lines` (concatenated; a line never repeats) or `slots` |
| `at` | `root`: in a monorepo the file goes to the project root, not into each app |
| `source` | Where a copy came from: repository, path, a 40-character commit and the license |
| `blocks[]` | Each block is a name, or `{ "name": "i18n.md", "requires": ["ui"] }` when it only arrives under a condition. In a `json` file a block can set `"keepExisting": true`: what the scaffolder already wrote wins |

**Several modules can contribute to one file** only if every one declares it with `blocks`, the same `assemble` and the same `mode` (the exception is a `slots` file, below). `core-quality` and `agent-workflow` both add to `.gitignore`. Any other clash is `FILE_DOUBLE_OWNER`, naming the modules. If no block of a file meets its conditions, the file is not generated: without agents there is no empty `.mcp.json`.

**Only an entry that applies to a project claims its path.** A module can declare `playwright.config.ts` twice, one for `framework:angular` and one for `framework:react`: in any project only one applies. If two apply, or one is unconditional, it is a clash.

Capabilities come from what the chosen modules provide, from the rigor (`rigor:production`), and from `scaffold`, which canon adds when a selected module declares a scaffolder.

## Building on top of a scaffolder

The official CLI generates the base (`create-vite`, `nest new`); the catalog owns what goes on top. `canon create` does, in order: check the destination is empty, run the `scaffold` command, delete the `remove` files, build every file on top of what is now on disk, write them, run the `commands`, and only then write `.canon.json`.

- A `scaffold` is a list of arguments, never a shell string, and there is one per app.
- `json` and `lines` files start from the file the scaffolder wrote, then add blocks in `core → foundation → addon` order, so a framework overrides a core default whatever order was chosen. A scaffolder's JSON may carry comments; canon reads them and does not write them back.
- The scaffolder wins on what it pins: a block with `keepExisting` only adds the keys that are missing.
- A scaffolder that fails runs once more from an empty folder; a second failure stops and names the command.
- `markdown` files ignore what the scaffolder wrote.
- The versions chosen are the highest every chosen module accepts. `canon refresh` derives, per module, the ranges its packages require of the others (`constraints` in `versions.json`; never written by hand), and `create` picks within them. If nothing satisfies every range it stops before writing, naming each module and range (`COMPAT_UNSATISFIED`).

## Slots

A slot is a named hole in a seeded skeleton that several modules can fill. It exists because a `lines` file drops a repeated line, so two blocks that both end in `});` would lose one closer.

One module owns the file with a `template`, the skeleton. In it a slot is a line that ends in `canon:slot <name>`, after any comment prefix; the line's indentation is the slot's.

```ts
app.use(express.json());
// canon:slot middleware
app.use(notFound);
```

Other modules declare the same `path` with `assemble: "slots"` and the same `mode`. A block is a file with sections, each opened by a line `canon:fill <name>`:

```
// canon:fill middleware
app.use(rateLimiter);
```

- A filled line is inserted as written, with the slot's indentation, and never deduplicated.
- An empty slot disappears, marker included.
- The order inside a slot is `core → foundation → addon`, then the module id, so the same modules always give the same file.
- A block that names a slot the skeleton does not have is `SLOT_UNKNOWN`; a contribution with no owner is `SLOT_NO_TEMPLATE`.
- Conditions work as anywhere else, on the entry and on each block.
- `slots` files are text: no JSON parsing, no block markers.

## Command stages

A command declares when it runs, not who came before it. `stage` is one of:

| Stage | For |
|---|---|
| `setup` (the default) | Installing and initializing: `git init`, `pnpm install` |
| `generate` | Writing source files that later commands compile |
| `derive` | Building and deriving artifacts from the app |
| `finish` | Last, once every other file exists: a formatter's final write |

Within a stage commands run root first, then `core → foundation → addon`, then by module id. The order of a recipe never matters. A command with `afterState: true` (the first commit) runs after `.canon.json` is written.

## The monorepo topology

`topology` is `single-app` or `monorepo`. `create` takes it from the recipe, the board or `--topology`. A monorepo is:

```
my-app/
├── apps/web/             the web framework and its modules
├── apps/api/             the API framework and its modules
├── packages/contracts/   schemas shared by web and API
└── AGENTS.md · package.json · pnpm-workspace.yaml · biome.json · lefthook.yml
```

A `foundation` with `app: "web" | "api" | "docs"` is an app; it lives in `apps/<app>` and its scaffold runs there. Two foundations of the same `app` are `APP_DOUBLE`; a `scaffold` without `app` is `APP_INVALID`.

**Where a module lands.** Capabilities are computed per context. An app's context holds what its own foundation provides, what the shared modules provide and `topology:monorepo`, and also what the other apps' foundations provide under their name (`web:framework:react` inside the API). The root context holds the union. A module applies to every context whose capabilities meet its `requires`: a module with none lands in every app, one that requires `ui` only where there is a UI. A file or command with `at: "root"` lands once, at the root.

In a single app the root and the app are the same folder, `at` changes nothing and `app` is ignored: no module needs an edit to work in both.

## Recipes

A recipe is a saved combination, data and not code:

```json
{
  "id": "webapp",
  "name": "WebApp",
  "description": "A React app built with Vite and styled with Tailwind, with no API.",
  "status": "trial",
  "topology": "single-app",
  "modules": ["core-quality", "agent-workflow", "framework-react-vite", "styling-tailwind"],
  "asks": ["projectName", "locale"]
}
```

`id`, `name`, `description`, `status`, `topology`, `modules` (not empty) and `asks` are required; `rigor` (`experiment` or `production`) is optional. A retired recipe is `rejected` and carries `retired: { at, reason }`: `create` refuses it and the menu does not list it. The recipe called `default` is what `create` uses without `--recipe` and what the matrix varies; a catalog needs one.

## matrix.json

`canon matrix` derives its cases from the catalog: each base recipe, each option of a category in place of the base's (`with-<module>`), each activated category emptied (`without-<category>`), and, when a base has both a web and an API framework, every web framework with every API framework. `matrix.json` adds what cannot be derived:

```json
{
  "bases": ["webapp", "api"],
  "extra": [{ "id": "plain", "why": "a project without a framework", "modules": ["core-quality"], "base": "webapp" }],
  "pairs": [{ "modules": ["a", "b"], "why": "both register a service worker", "base": "webapp" }]
}
```

- `bases` lists recipes (besides `default`) that get the same treatment, their case ids prefixed with the recipe.
- `extra` is a fixed case. An entry with a `base` and no `modules` creates that recipe as it is, at its own rigor.
- `pairs` is two modules known to meet. Every entry says `why`.

A new module gets its case with no code. Each case runs `canon create` and then `verify` and the module's `proof`; the result and a fingerprint of what the case is built from go to `matrix-results.json` next to the catalog. See [commands](commands.md#canon-matrix).

## Writing the catalog with `canon catalog`

Everything on this page can be written by hand. `canon catalog` writes it for you, asking piece by piece: a library (module, guide and `versions.json` entry), a file of a module, a category, a recipe, a matrix case, an agent rule, an MCP server. It lists what it wrote and never commits. Each module also carries a `guide.md` that `canon catalog` shows when you modify it: keep it short, and say how to change the module and how to verify the change.
