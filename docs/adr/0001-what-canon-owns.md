# ADR 0001 — What canon owns

- Date: 2026-08-30
- Status: accepted

## Context

An earlier attempt at a project generator got stuck with two of six planned foundations. Three causes, in order of weight:

1. The content of the generated projects lived inside the generator's TypeScript code. Changing a linter rule meant editing TypeScript, recompiling and running fixtures.
2. Every supported composition needed a fixture that really installed and compiled. With N foundations times M add-ons, that cost grows combinatorially and one person pays for it.
3. It only knew how to create projects. The real pain, "I forgot to carry that rule over to the project that already exists", was never addressed.

## Decision

**canon does not own any framework's scaffold. It owns the layer on top.**

| Layer | Owner |
|---|---|
| Framework scaffold | The official CLI: `create-vite`, `nest new` |
| Package versions | canon, via `versions.json` with channels |
| Quality configuration | canon |
| Scripts and command contract | canon |
| Hooks, CI, guardrails | canon |
| Documentation and agent rules | canon |
| Product code | Nobody: it is a seed and is forgotten |

And as a direct consequence: **creating is applying onto an empty folder**. There is one engine, not two separate paths for creating and updating.

## Consequences

**In favor.** Supporting a new framework costs a thin adapter instead of a template plus a heavy fixture, so a multi-stack catalog maintained by one person stops being aspirational. Most of the value (a well-written `AGENTS.md`, a consistent command contract, a tuned linter configuration) is framework-independent, so it is written once and serves them all.

**Against.** canon depends on the official scaffolders continuing to exist and to keep their non-interactive flags. When one changes, the normalization has to be adjusted. That risk is accepted: it is much smaller than maintaining templates of our own that age on their own and in silence.

**What this decision repeals.** The earlier principle that "supported means tested" was correct but binary, and turned every new idea into a perpetual maintenance commitment before knowing whether it would be used. It is replaced by a module lifecycle, `trial`, `approved` and `rejected`, which the CLI shows, so experimental modules can exist without lying about what they guarantee.
