import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { universalCapabilities, withAutoModules } from './catalog.ts';
import { AGENT_ONLY_OUTPUT, DESCRIPTIVE_KEYS, DIR, ENCODING, FILE } from './constants.ts';
import { hashContent } from './core.ts';
import type { MatrixCase } from './matrix.ts';
import type { CanonModule, ModuleFile } from './modules.ts';
import { resolveSelection } from './modules.ts';
import { installedBy } from './refresh.ts';
import type { VersionManifest } from './versions.ts';
import { resolveVersions, templateValues } from './versions.ts';

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
const PIN_SUFFIX = /Pin$/;
// What every project is built with whatever its modules: the runtime and the package manager.
const ALWAYS = ['nodeVersion', 'packageManager', 'packageManagerVersion'] as const;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
}

// Everything a module is made of: its manifest, its templates and its blocks.
export function textOf(module: CanonModule): string {
  return [join(module.dir, FILE.module), ...walk(join(module.dir, DIR.files)), ...walk(join(module.dir, DIR.blocks))]
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path, ENCODING))
    .join('\n');
}

const agentOnly = (file: { path?: unknown }): boolean =>
  typeof file.path === 'string' && AGENT_ONLY_OUTPUT.test(file.path);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// What a module contributes to a case's result: its manifest without what only describes it, and its templates and
// blocks, minus the files only agents read (and the parts only those files use).
export function buildTextOf(module: CanonModule): string {
  const partsOf = (file: ModuleFile): string[] => [
    ...(file.template === undefined ? [] : [join(module.dir, DIR.files, file.template)]),
    ...(file.blocks ?? []).map((block) => join(module.dir, DIR.blocks, block.name)),
  ];
  const used = new Set(module.files.filter((file) => !agentOnly(file)).flatMap(partsOf));
  const skipped = new Set(
    module.files
      .filter(agentOnly)
      .flatMap(partsOf)
      .filter((path) => !used.has(path)),
  );
  const raw: unknown = JSON.parse(readFileSync(join(module.dir, FILE.module), ENCODING));
  const manifest = isRecord(raw)
    ? Object.fromEntries(
        Object.entries(raw)
          .filter(([key]) => !(DESCRIPTIVE_KEYS as readonly string[]).includes(key))
          .map(([key, value]) =>
            key === 'files' && Array.isArray(value)
              ? [key, value.filter((entry) => !(isRecord(entry) && agentOnly(entry)))]
              : [key, value],
          ),
      )
    : raw;
  const parts = [...walk(join(module.dir, DIR.files)), ...walk(join(module.dir, DIR.blocks))].filter(
    (path) => !skipped.has(path),
  );
  return [JSON.stringify(manifest), ...parts.map((path) => readFileSync(path, ENCODING))].join('\n');
}

export type Fingerprinter = (entry: MatrixCase) => string;

// A case's fingerprint says whether running it again could give another answer: the modules it installs (their
// files), the versions those files and packages use, what the versions resolve to together, and the engine. It never
// reads the evidence, so a result and the fingerprint it was run under can be compared later.
export function fingerprinter(
  catalog: Map<string, CanonModule>,
  manifest: VersionManifest,
  engine: string,
): Fingerprinter {
  const texts = new Map<string, string>();
  const text = (module: CanonModule): string => {
    const known = texts.get(module.id);
    if (known !== undefined) return known;
    const read = buildTextOf(module);
    texts.set(module.id, read);
    return read;
  };
  const values = templateValues(manifest);

  return (entry) => {
    const ids = withAutoModules(entry.modules, catalog, entry.rigor, entry.topology);
    const modules = resolveSelection(ids, catalog, universalCapabilities(entry.rigor, entry.topology), entry.topology);
    const sorted = [...modules].sort((a, b) => a.id.localeCompare(b.id));
    const used = new Set<string>(ALWAYS);
    for (const module of sorted) {
      for (const match of text(module).matchAll(PLACEHOLDER)) {
        const name = (match[1] ?? '').replace(PIN_SUFFIX, '');
        if (name in values) used.add(name);
      }
    }
    const read = [...used].sort().map((name) => `${name}=${values[name]}|${values[`${name}Pin`] ?? ''}`);
    const installed = sorted.flatMap((module) =>
      installedBy(module, manifest).map((item) => `${module.id}:${item.name}@${item.version}`),
    );
    const picks = resolveVersions(ids, manifest).picks;

    return hashContent(
      JSON.stringify({
        case: [entry.modules, entry.rigor, entry.topology],
        modules: sorted.map((module) => [module.id, text(module)]),
        read,
        installed,
        picks,
        engine,
      }),
    );
  };
}
