import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CANON_ROOT } from '../src/constants.ts';

// The catalog the engine's own tests read: small, public, and the same on every machine.
export const EXAMPLE_ROOT = join(CANON_ROOT, 'examples', 'catalog');

export function fixtureRoot(
  modules: Record<string, Record<string, unknown>>,
  categories: unknown[],
  versionPackages: Record<string, unknown> = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'canon-catalog-'));
  mkdirSync(join(root, 'modules'), { recursive: true });
  writeFileSync(join(root, 'categories.json'), JSON.stringify({ categories }));
  writeFileSync(join(root, 'versions.json'), JSON.stringify({ schemaVersion: 1, packages: versionPackages }));

  for (const [id, manifest] of Object.entries(modules)) {
    mkdirSync(join(root, 'modules', id), { recursive: true });
    writeFileSync(
      join(root, 'modules', id, 'module.json'),
      JSON.stringify({
        id,
        kind: 'addon',
        // approved, not trial, so a fixture module can freely declare `recommended: true` as
        // most of these tests do: a trial module can never be recommended.
        status: 'approved',
        history: [],
        reason: 'test module',
        provides: [],
        requires: [],
        conflicts: [],
        reviewedAt: '2026-09-19',
        reviewEvery: '6 months',
        watch: [],
        ...manifest,
      }),
    );
  }

  return root;
}
