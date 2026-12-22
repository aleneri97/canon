# Instructions for agents working on canon

Read this file before touching anything. `CLAUDE.md` is a symlink to this file.

## What canon is

canon creates projects from a **catalog** of conventions: modules, recipes and a versions file. Someone learns something in a project (a library that will become obsolete, a rule their agents need, a guardrail that would have saved a bug) and changes the catalog; the next project they create already has it.

The priority is for `canon create` to produce excellent projects. `canon update` exists and is tested, but it is not where the work goes: if you hesitate between improving `create` or `update`, `create` wins.

## The rule that orders the architecture

canon **does not own any framework's scaffold.** The official CLI generates that (`create-vite`, `nest new`), and it is always up to date for free. canon owns the layer on top: configuration, scripts, hooks, CI, documentation, agent rules and versions.

If a proposal means maintaining a framework template by hand, it is badly framed. The right way is to invoke the official scaffolder and normalize its output. See `docs/adr/0001-what-canon-owns.md`.

## Structure

```
packages/cli/       the engine. Nothing here reaches the generated projects
examples/catalog/   a small catalog that works: modules, recipes, versions
docs/               architecture, the catalog format, commands
```

**The engine never carries what a project receives.** If adding a module forces you to touch `packages/`, the abstraction has a problem: say so instead of adding a special case. The catalog format is in `docs/catalog-format.md`; read it before changing anything under `examples/catalog`.

Templates carry a `.tpl` extension for a mechanical reason: a file called `.gitignore` inside `files/` would be read by git as ignore rules for the repository. The real name of the generated file comes from `path` in `module.json`.

Variables are written `{{like_this}}`. The renderer is deliberately plain: no conditionals or loops. When something needs logic, it goes in the module.

**No template writes a version number by hand.** It is requested from the manifest (`{{biomeVersion}}`, `{{nodeVersion}}`). If a template needs a version, add it to `versions.json` with its channel.

### The four modes

Each file a module places declares one:

- `seeded`: content the project owner writes (`README.md`, `src/`)
- `merged`: lists where order does not matter (`.gitignore`, scripts)
- `managed`: configuration canon must be able to change for everyone
- `linked`: may live in a package (not implemented yet)

## Commands

```bash
node packages/cli/src/canon.ts help
node packages/cli/src/canon.ts create demo --catalog examples/catalog
pnpm run test:engine
pnpm run typecheck
pnpm exec biome ci .
pnpm run test:package
```

Requires Node 22.18 or later. **No dependencies, and no build step to develop**, on purpose: a clone runs from its sources with nothing installed. Only the npm package (`canon-cli`) is compiled, by `packages/cli/scripts/build-package.ts` when it is packed, because Node does not run TypeScript under `node_modules`. The only packages in `package.json` are development tools: `typescript` and `@types/node` for `pnpm run typecheck` (nothing is emitted) and Biome, pinned to the version `biome.json` names. Do not add dependencies unless asked: each one is a long-term maintenance decision.

## When writing code

- English everywhere: identifiers, comments, messages, documentation and file names.
- No hardcoded strings. User-facing text lives in `packages/cli/src/messages.ts`; magic values (file names, error codes, flags, keys, states, environment variable names) live in `constants.ts`.
- Omit comments whenever possible: the code must explain itself. If a comment is still useful, keep it short and explain **why**, never what the line below does.
- No `any`. No `enum` or `namespace` (Node rejects them when running TypeScript directly).
- Nothing writes to disk outside `engine.ts`. It is the only door.
- Every path that comes from a module goes through `safeJoin`.
- Reuse before you write: check whether existing code already does it.

## When finishing a change

1. `pnpm run test:engine`, `pnpm run typecheck` and `pnpm exec biome ci .`. If you changed how the engine finds its files or what the package ships, `pnpm run test:package` too.
2. Try it by hand: `cd sandbox && node ../packages/cli/src/canon.ts create demo --catalog ../examples/catalog`.
3. If you changed a contract (the catalog format, a command or an option), update `docs/` and `README.md` in the same change. `docs/commands.md` has a test that keeps it in step with the help.

Work in small, coherent changes: one change, its verification, a short report. Do not commit, push or open a pull request without the person you work for asking you to.

## What not to do

- Do not create summary `.md` files of what you did.
- Do not rewrite existing code without first checking whether it can be reused.
- Do not leave loose literals.
- Do not add a dependency, and do not write a version number in a template.
- Do not name a person, a company or a private project in the code, the docs or the example catalog.
