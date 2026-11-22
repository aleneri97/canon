import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SYSTEM_CAPABILITIES } from '../src/catalog.ts';
import { APP_CAPABILITY_SEPARATOR } from '../src/constants.ts';
import type { Conditions } from '../src/modules.ts';
import { loadCategories, loadModules } from '../src/modules.ts';
import { fillNames, slotNames } from '../src/slots.ts';

const asked = (target: Conditions): string[] => [
  ...(target.requires ?? []),
  ...(target.requiresAny ?? []),
  ...(target.unless ?? []),
];

// Rules any catalog must meet, whatever it contains: the same checks run on the example and on a private catalog.

/** Every capability a condition names is provided by a module of the catalog, or set by canon itself. */
export function capabilityProblems(root: string, planned: Iterable<string> = []): string[] {
  const modules = [...loadModules(root).values()];
  const provided = new Set([...modules.flatMap((module) => module.provides), ...SYSTEM_CAPABILITIES, ...planned]);
  // `web:spa` is what the foundation of the web app provides, seen from another app's context.
  const providedByAnApp = (capability: string): boolean => {
    const at = capability.indexOf(APP_CAPABILITY_SEPARATOR);
    const [app, own] = [capability.slice(0, at), capability.slice(at + 1)];
    return modules.some((module) => module.app === app && module.provides.includes(own));
  };

  const wanted = [
    ...modules.map((module) => ({ who: module.id, capabilities: asked(module) })),
    ...modules.flatMap((module) =>
      module.files.flatMap((file) => [
        { who: `${module.id} → ${file.path}`, capabilities: asked(file) },
        ...(file.blocks ?? []).map((block) => ({
          who: `${module.id} → ${file.path} → ${block.name}`,
          capabilities: asked(block),
        })),
      ]),
    ),
    ...modules.flatMap((module) => [
      ...(module.scaffoldArgs ?? []).map((entry) => ({
        who: `${module.id} → scaffoldArgs`,
        capabilities: asked(entry),
      })),
      ...(module.commands ?? []).map((entry) => ({
        who: `${module.id} → ${entry.run.join(' ')}`,
        capabilities: asked(entry),
      })),
      ...(module.remove ?? []).map((entry) => ({
        who: `${module.id} → remove ${entry.path}`,
        capabilities: asked(entry),
      })),
    ]),
    ...loadCategories(root).map((category) => ({ who: `category ${category.id}`, capabilities: asked(category) })),
  ];

  return wanted.flatMap(({ who, capabilities }) =>
    capabilities
      .filter((capability) => !provided.has(capability) && !providedByAnApp(capability))
      .map((capability) => `${who} asks for "${capability}" and nobody provides it`),
  );
}

/** Every slot a block fills exists in the skeleton of its file. */
export function slotProblems(root: string): string[] {
  const modules = [...loadModules(root).values()];
  const skeletons = new Map<string, string[]>();
  for (const module of modules) {
    for (const file of module.files) {
      if (file.template === undefined) continue;
      const names = slotNames(readFileSync(join(module.dir, 'files', file.template), 'utf8'), file.path);
      skeletons.set(file.path, [...(skeletons.get(file.path) ?? []), ...names]);
    }
  }

  const problems: string[] = [];
  for (const module of modules) {
    for (const file of module.files) {
      if (file.assemble !== 'slots') continue;
      const known = skeletons.get(file.path) ?? [];
      if (known.length === 0) problems.push(`${module.id}: ${file.path} has no skeleton with slots`);
      for (const block of file.blocks ?? []) {
        for (const slot of fillNames(readFileSync(join(module.dir, 'blocks', block.name), 'utf8'))) {
          if (!known.includes(slot))
            problems.push(`${module.id}: ${block.name} fills "${slot}", which ${file.path} does not have`);
        }
      }
    }
  }
  return problems;
}
