# How to change machine-pnpm

A `machine` module is not installed in the project: it is a program that lives on the machine. `canon create` checks
every machine tool a project needs before it writes anything, prints it as found, outdated or missing, and records the
result in `.canon.json`. `canon doctor` runs the same checks again later.

## What it declares

In `module.json`, the `machine` block:

- `bin` and `check`: the program and the command that prints its version, as an argument list, never a shell string.
- `expects`: the version the project needs, as a template (`{{packageManagerVersion}}`, from `versions.json`). Without it
  any version counts as found.
- `install` and `upgrade`: the command to offer, per `process.platform`. Only `darwin` is written here; add `linux` or
  `win32` entries for the machines you use.
- `scope`: `project` when canon writes something into the project because of it, `user` when it is once per person.

In a terminal, for a missing or outdated tool, `create` offers to run the command, to continue without it, or (only when
you chose the module yourself) to deselect it. Without a terminal, or with `--dry-run`, it only reports.

## Change it

- A different install command: edit `install` and `upgrade`. A tool that is not a Homebrew formula is installed at a
  release `versions.json` holds (under `tools`), never at `main` or `latest`.
- A new tool: copy this module, change `bin`, `check` and the commands, and make its `requires` name the capability that
  makes it necessary, so it is only checked for projects that need it.

## Verify

    canon create test --dry-run
    canon doctor
