import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DIR, ENCODING } from './constants.ts';

// Files of different modules with the same text, grouped (each group is `module/folder/file` paths). Short fragments are left out:
// a three-line block that two modules share is not worth a shared owner, a fifty-line template is.
export function duplicateContent(modulesDir: string, minLines: number): string[][] {
  const groups = new Map<string, string[]>();
  for (const id of readdirSync(modulesDir)) {
    for (const folder of [DIR.files, DIR.blocks]) {
      const base = join(modulesDir, id, folder);
      if (!existsSync(base)) continue;
      for (const name of readdirSync(base)) {
        const path = join(base, name);
        if (statSync(path).isDirectory()) continue;
        const text = readFileSync(path, ENCODING);
        if (text.trim().split('\n').length < minLines) continue;
        const key = createHash('sha256').update(text).digest('hex');
        groups.set(key, [...(groups.get(key) ?? []), `${id}/${folder}/${name}`]);
      }
    }
  }
  return [...groups.values()]
    .filter((paths) => new Set(paths.map((path) => path.split('/')[0])).size > 1)
    .map((paths) => paths.sort())
    .sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''));
}
