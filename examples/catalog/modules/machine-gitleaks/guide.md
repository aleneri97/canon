# How to change machine-gitleaks

This is a `machine` module: it declares a program that lives on the machine, and `canon create` checks for it before
writing anything. Read [`machine-pnpm`](../machine-pnpm/guide.md) first for what the `machine` block means.

## What it is for

`core-quality`'s pre-commit hook and its `secrets` script run the `gitleaks` binary, which is not an npm package. Without
it the hook warns and commits are not scanned, so `create` says so up front and offers the install command. The hook itself is per project,
in `lefthook.yml`; this module only checks that the program exists.

`requires: ["quality"]` makes it automatic for every project that has `core-quality`.

## Change it

- To use another secret scanner: change `bin`, `check` and `install`, and change the command in `core-quality`'s
  `lefthook.tpl` and its `secrets` script, which name `gitleaks`.
- To stop checking for it: remove the module. The hook would still warn on a machine without the binary, but
  `create` and `doctor` would not.

## Verify

    canon create test --dry-run
    canon doctor
