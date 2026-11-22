## What this changes and why

<!-- One or two sentences. Link the issue if there is one. -->

## Checklist

- [ ] `pnpm run test:engine` and `pnpm run typecheck` pass
- [ ] Biome is clean (`pnpm exec biome ci .`)
- [ ] A behavior change has a test, and a changed contract has its docs (`docs/`, `README.md`) updated in this PR
- [ ] No dependency was added (see CONTRIBUTING.md), no hand-written version number, no user-facing text outside `messages.ts`
- [ ] If this touches `examples/catalog`: `canon matrix --catalog examples/catalog` passes
