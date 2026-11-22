import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { test } from 'node:test';
import { STATUS } from '../src/constants.ts';
import type { CanonModule } from '../src/modules.ts';
import { loadCategories, loadModules, loadRecipes } from '../src/modules.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const modules = [...loadModules(EXAMPLE_ROOT).values()];
const categories = loadCategories(EXAMPLE_ROOT);
const recipes = [...loadRecipes(EXAMPLE_ROOT).values()];

/** Lo rechazado no se ofrece: no compite por recomendado ni necesita `bestFor`. */
const active = modules.filter((module) => module.status !== STATUS.rejected);

const activeCategories = categories.filter((category) => category.retired === undefined);

const optionsOf = (categoryId: string): CanonModule[] => active.filter((module) => module.category === categoryId);

test('every module id matches its folder name', () => {
  for (const module of modules) {
    assert.equal(module.id, basename(module.dir), `${module.dir}: id "${module.id}" does not match the folder`);
  }
});

test('no category has two recommended options in the same context', () => {
  const context = (module: CanonModule): string =>
    JSON.stringify([[...module.requires].sort(), [...(module.requiresAny ?? [])].sort()]);

  for (const category of activeCategories) {
    const always = optionsOf(category.id).filter((option) => option.recommended === true);
    const seen = new Map<string, string>();

    for (const option of always) {
      const key = context(option);
      const other = seen.get(key);
      assert.equal(
        other,
        undefined,
        `"${category.title}": "${other}" and "${option.id}" are recommended at the same time`,
      );
      seen.set(key, option.id);
    }

    // Two conditional recommendations sharing a capability also collide.
    const claimed = new Map<string, string>();
    for (const option of optionsOf(category.id)) {
      if (!Array.isArray(option.recommended)) continue;
      for (const capability of option.recommended) {
        const other = claimed.get(capability);
        assert.equal(
          other,
          undefined,
          `"${category.title}": "${other}" and "${option.id}" are recommended with "${capability}"`,
        );
        claimed.set(capability, option.id);
      }
    }
  }
});

test('every category declared by a module exists in categories.json', () => {
  const known = new Set(categories.map((category) => category.id));

  for (const module of modules) {
    if (module.category === undefined) continue;
    assert.ok(
      known.has(module.category),
      `${module.id} declares the category "${module.category}" and it does not exist`,
    );
  }
});

test('every package a module installs has a version in versions.json', () => {
  const versions = loadVersions(EXAMPLE_ROOT).packages;

  for (const module of modules) {
    // A rejected module installs nothing: its packages are only how a later add recognises it.
    if (module.status === 'rejected') continue;
    for (const name of module.packages ?? []) {
      assert.ok(name in versions, `${module.id} installs "${name}" and versions.json does not declare it`);
    }
  }
});

test('recipes point to real, non-rejected modules', () => {
  const byId = new Map(modules.map((module) => [module.id, module]));

  for (const recipe of recipes) {
    for (const id of recipe.modules) {
      const module = byId.get(id);
      assert.ok(module !== undefined, `recipe "${recipe.id}" uses "${id}" and it does not exist`);
      assert.notEqual(module.status, STATUS.rejected, `recipe "${recipe.id}" uses "${id}", which is rejected`);
    }
  }
});

test('a trial module is never recommended: it is shown, but never pre-selected', () => {
  for (const module of modules) {
    if (module.status !== STATUS.trial) continue;
    assert.equal(module.recommended, undefined, `${module.id} is trial and should not be recommended`);
  }
});

test('alternatives say when to choose them (bestFor)', () => {
  for (const category of activeCategories) {
    const options = optionsOf(category.id);
    if (options.length < 2) continue;

    // The always-recommended option is the default and does not compete with itself.
    for (const option of options.filter((candidate) => candidate.recommended !== true)) {
      assert.ok(option.bestFor, `"${category.title}" has ${options.length} options and "${option.id}" has no bestFor`);
    }
  }
});

// A skill canon wrote has no upstream to point to: it is edited here, so there is no `source` and no frozen copy.
const SKILLS_WRITTEN_BY_CANON = ['launch-review'];

test('every module declares its review and its history with valid dates, and every skill its origin', () => {
  const isDate = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));

  for (const module of modules) {
    assert.ok(isDate(module.reviewedAt), `${module.id}: reviewedAt "${module.reviewedAt}" is not YYYY-MM-DD`);

    for (const transition of module.history) {
      assert.ok(
        isDate(transition.at),
        `${module.id}: a transition to "${transition.to}" has "at" = "${transition.at}", not YYYY-MM-DD`,
      );
    }

    // Skills are files of the agents module, and each states where it came from, unless canon wrote it.
    for (const file of module.files) {
      const skill = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(file.path)?.[1];
      if (skill !== undefined && !SKILLS_WRITTEN_BY_CANON.includes(skill)) {
        assert.ok(file.source !== undefined, `${module.id}: ${file.path} is a skill and does not declare "source"`);
      }
    }
  }
});

/** Las rutas de plantillas y bloques que los `module.json` declaran: lo que puede llegar a un proyecto. */
const declaredParts = (): { module: string; path: string }[] =>
  modules.flatMap((module) =>
    module.files.flatMap((file) => [
      ...(file.template === undefined ? [] : [{ module: module.id, path: join(module.dir, 'files', file.template) }]),
      ...(file.blocks ?? []).map((block) => ({ module: module.id, path: join(module.dir, 'blocks', block.name) })),
    ]),
  );

test('every template and block a module declares exists on disk', () => {
  // `buildPlan` only notices at generation time, and a gated block may not be generated in most tests.
  for (const { module, path } of declaredParts()) {
    assert.ok(existsSync(path), `${module} declares ${relative(EXAMPLE_ROOT, path)} and it does not exist`);
  }
});

test('no declared block or template carries PENDING markers: what canon catalog creates is unfinished', () => {
  // Only declared files count: retiring keeps the template on disk, and an orphan is never generated.
  const pending = declaredParts()
    .filter(({ path }) => existsSync(path) && readFileSync(path, 'utf8').includes('PENDING'))
    .map(({ path }) => relative(EXAMPLE_ROOT, path));

  assert.deepEqual(pending, [], 'complete these files before committing');
});

// A tool canon installs on a machine skips everything versions.json gives (a version, the wait, the verification),
// so its command must name the release it was checked at. Homebrew has no way to pin one and is the exception.
test('a machine tool is installed at a pinned release, never at latest or at a branch', () => {
  const floating = /\/(main|master|HEAD)\/|releases\/latest|\/latest\//;
  const globalNpm = /^(npm|pnpm|yarn)$/;

  for (const module of modules.filter((entry) => entry.machine !== undefined)) {
    const { install = {}, upgrade = {}, setup } = module.machine ?? { bin: '' };
    const commands = [...Object.values(install), ...Object.values(upgrade), ...(setup === undefined ? [] : [setup])];

    for (const argv of commands) {
      const text = argv.join(' ');
      assert.doesNotMatch(text, floating, `${module.id}: "${text}" fetches a moving target`);
      if (globalNpm.test(argv[0] ?? '') && /\b(-g|--global|add)\b/.test(text)) {
        const packageName = argv.find(
          (part) =>
            /^@?[a-z][\w./-]*(@.+)?$/i.test(part) && !part.startsWith('-') && !/^(install|i|add|global)$/.test(part),
        );
        assert.match(
          packageName ?? '',
          /.@[^@]+$/,
          `${module.id}: "${text}" installs a global package with no version`,
        );
      }
    }
  }
});

test('every {{value}} in a machine command exists in versions.json', () => {
  const manifest = loadVersions(EXAMPLE_ROOT);
  const known = new Set(
    [...Object.values(manifest.packages), ...Object.values(manifest.tools ?? {})].flatMap((entry) =>
      entry.templateValue === undefined ? [] : [entry.templateValue, `${entry.templateValue}Pin`],
    ),
  );
  const answers = new Set(['packageManager', 'packageManagerVersion', 'nodeVersion']);

  for (const module of modules.filter((entry) => entry.machine !== undefined)) {
    const { install = {}, upgrade = {}, setup, expects } = module.machine ?? { bin: '' };
    const parts = [...Object.values(install).flat(), ...Object.values(upgrade).flat(), ...(setup ?? []), expects ?? ''];
    for (const name of parts.flatMap((part) =>
      [...part.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1] ?? ''),
    )) {
      assert.ok(known.has(name) || answers.has(name), `${module.id}: {{${name}}} is not in versions.json`);
    }
  }
});
