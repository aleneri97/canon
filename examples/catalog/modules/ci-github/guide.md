# How to change ci-github

## What it is

The workflow every project receives, whatever its rigor: `.github/workflows/ci.yml` installs with the lockfile
frozen and runs `verify` (Biome, typecheck, Knip and the tests) on every pull request and every push to `main` or
`develop`. It is an automatic module: it does not appear in the menu, it enters when the project has `core-quality`.

## Change what it runs

1. Edit `modules/ci-github/files/ci.tpl`.
2. Versions come from `tools` in `versions.json` (`{{checkoutVersion}}`, `{{pnpmActionSetupVersion}}`, `{{setupNodeVersion}}`).
3. Every `uses:` is pinned by hash with its version in a comment: when bumping a version change `resolved` and `pin`
   together (`canon refresh` does it).
4. Do not write GitHub Actions expressions shaped like a dotless variable: the renderer would take them for a canon variable.

## Add a job

A job that needs a service (a smoke test that starts a database in Docker, an end-to-end test that needs a browser) is a new job in the same
file, not part of `verify`.

## Verify

    pnpm test
    pnpm demo create test --dry-run

And in a created project: actionlint and zizmor over `.github/workflows/ci.yml`.
