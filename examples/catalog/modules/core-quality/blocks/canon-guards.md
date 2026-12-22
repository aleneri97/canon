## Active guards

Rigor **experiment**: Biome {{biomeVersion}} (format and lint), the TypeScript typecheck,
Gitleaks (secrets, on every commit where it is installed) and Knip {{knipVersion}} (unused code and dependencies).
`{{packageManager}} run verify` runs them in order.
