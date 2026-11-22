# How to change styling-tailwind

## What it does

- **React + Vite:** the `@tailwindcss/vite` plugin goes into `vite.config.ts` through its `plugins` slot, and
  `src/tailwind.css` (`@import "tailwindcss"`) is imported from `main.tsx` through its `imports` slot. `index.css` stays the
  framework's. Both packages' versions are in `versions.json` (`tailwindcssVersion`, `tailwindcssViteVersion`), never in a template.
- **Any other framework** still leaves a note in `docs/`, until a module wires it.

## Add an alternative (Sass, for example)

`pnpm catalog` → Add → A library, in the Styling category. Since the recommended one here is Tailwind, the new one must say in
`bestFor` when to choose it.

## Verify

    pnpm test
    canon matrix --only styling-tailwind
