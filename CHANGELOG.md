# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/), with the usual caveat that anything before 1.0 may change.

## [Unreleased]

## [0.2.2] - 2026-12-21

### Changed

- The README starts with `npx canon-cli`, so canon can be tried without installing it, and lists Gitleaks as optional.

### Fixed

- In the example catalog, the pre-commit hook no longer fails when Gitleaks is not installed: it warns and lets the commit through. Before, the first commit of a new project failed on a machine without it.
- The `create` menu no longer says that WebApp is Angular, or that Default has a docs hub: both depend on your catalog.

## [0.2.1] - 2026-12-21

### Changed

- `canon why`, `canon help` and `canon catalog` say "your catalog" where they said "the canon repo", which an installed package does not have.
- First release published from GitHub Actions with trusted publishing, with provenance.

## [0.2.0] - 2026-12-21

### Added

- canon is on npm as `canon-cli`: `npm install -g canon-cli`, or `npx canon-cli`. The command is still `canon`.
- `canon init <folder>` copies the example catalog into a folder of yours. The package carries that catalog.

### Changed

- The package ships compiled JavaScript, because Node does not run TypeScript under `node_modules`. A clone still runs from its sources, with no build step.

### Fixed

- A copy of a catalog that itself sits under `node_modules` is no longer left empty.

## [0.1.1] - 2026-11-21

### Fixed

- `canon refresh` gives up on a registry request that never answers with a timer that keeps Node running. Before, the process could end with the request still pending, and the engine tests failed on Node 22.18.

## [0.1.0] - 2026-11-21

### Added

- First public release of the engine.
- `canon create`: a project from a recipe, a list of modules or an interactive board, applied on top of the official scaffolder.
- `canon why`, `status`, `outdated`, `doctor` and `update` for a project created by canon.
- `canon catalog`: guided editing of a catalog.
- `canon matrix`: a project per module and known pair, with `verify`, with evidence stored per case.
- `canon refresh` (with `--verify`) and `canon hold`: versions declared by channel and re-resolved against their sources.
- `--catalog <folder>` and `CANON_CATALOG` to read a catalog from anywhere; `canon help <command>` for the usage of one command.
- `examples/catalog`: a small catalog that works, with twelve modules and three recipes.
- Documentation: architecture, the catalog format and the command reference.

[Unreleased]: https://github.com/aleneri97/canon/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/aleneri97/canon/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/aleneri97/canon/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/aleneri97/canon/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/aleneri97/canon/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/aleneri97/canon/releases/tag/v0.1.0
