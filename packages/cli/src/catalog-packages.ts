import type { Change } from './catalog-changes.ts';
import { templateValueFor, templateValueProblem, usedTemplateValues } from './catalog-files.ts';
import { PACKAGE_SOURCE, VERSION_PLACEHOLDER } from './constants.ts';
import { today } from './core.ts';
import type { CanonModule } from './modules.ts';
import type { VersionManifest } from './versions.ts';

// What editing a module's `packages` list changes: the list itself, and a versions.json entry at the placeholder for each name
// nobody has one for (to be resolved by `canon refresh --only`). A name taken off keeps its entry: another module may install it.
export function packageChanges(
  module: CanonModule,
  names: string[],
  manifest: VersionManifest,
  channel: string,
): { changes: Change[]; fresh: string[]; removed: string[] } {
  const current = module.packages ?? [];
  const fresh = names.filter((name) => !current.includes(name) && manifest.packages[name] === undefined);
  const removed = current.filter((name) => !names.includes(name));

  const used = usedTemplateValues(manifest);
  const values: Record<string, string> = {};
  for (const name of fresh) {
    let value = templateValueFor(name);
    while (templateValueProblem(value, used, Object.values(values)) !== undefined) value = `${value}2`;
    values[name] = value;
  }

  const changes: Change[] = [
    {
      kind: 'patch-module',
      id: module.id,
      ...(names.length === 0 ? { unset: ['packages'] } : { set: { packages: names } }),
    },
    ...(fresh.length === 0
      ? []
      : [
          {
            kind: 'add-packages' as const,
            entries: Object.fromEntries(
              fresh.map((name) => [
                name,
                {
                  channel,
                  source: PACKAGE_SOURCE,
                  resolved: VERSION_PLACEHOLDER,
                  resolvedAt: today(),
                  templateValue: values[name],
                },
              ]),
            ),
          },
        ]),
  ];
  return { changes, fresh, removed };
}
