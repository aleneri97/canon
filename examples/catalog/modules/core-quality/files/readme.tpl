# {{projectName}}

Created with canon on {{today}}.

## Getting started

Gitleaks (secrets on every commit) is a binary, not an npm package: install it
once with `brew install gitleaks`, or from https://github.com/gitleaks/gitleaks#installing.
Without it, the pre-commit hook warns and the commit goes on without being scanned.

`canon create` already ran `{{packageManager}} install`; after a fresh clone, run it yourself.

```bash
{{packageManager}} install
{{packageManager}} run verify
```

## Commands

| Command | What it does |
|---|---|
| `{{packageManager}} run check` | Format and lint |
| `{{packageManager}} run typecheck` | Types |
| `{{packageManager}} run knip` | Unused code and dependencies |
| `{{packageManager}} run secrets` | Secrets across the whole git history |
| `{{packageManager}} run test` | Tests |
| `{{packageManager}} run verify` | Format, types, unused code and tests, in order |

## About canon

The rules of this project —`biome.json`, `tsconfig.json`, `AGENTS.md`,
`lefthook.yml`— come from canon. To change them in all your projects, change them
there. `canon why <file>` tells you where each one came from.

This README is yours: canon wrote it once and never touches it again.
