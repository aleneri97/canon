import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { capabilitiesFor } from '../src/catalog.ts';
import { CanonError } from '../src/core.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { afterStateCommands, postCommands, removals, scaffoldCommand } from '../src/steps.ts';
import { fixtureRoot } from './fixtures.ts';

const ANSWERS = { projectName: 'demo', cliVersion: '22.1.8' };

const repo = (modules: Record<string, Record<string, unknown>>): string => fixtureRoot(modules, []);

const select = (root: string, ids: string[]): ReturnType<typeof resolveSelection> =>
  resolveSelection(ids, loadModules(root));

const angular = {
  kind: 'foundation',
  provides: ['framework:angular'],
  scaffold: { run: ['pnpm', 'dlx', '@angular/cli@{{cliVersion}}', 'new', '{{projectName}}'] },
};

test('the scaffold command is rendered with the answers and the args of the modules that apply', () => {
  const root = repo({
    'framework-angular': angular,
    tailwind: {
      scaffoldArgs: [
        { args: ['--style=tailwind'], requires: ['framework:angular'] },
        { args: ['--never'], requires: ['framework:react'] },
      ],
    },
  });
  const modules = select(root, ['framework-angular', 'tailwind']);

  assert.deepEqual(scaffoldCommand(modules, ANSWERS, capabilitiesFor(modules, undefined)), [
    'pnpm',
    'dlx',
    '@angular/cli@22.1.8',
    'new',
    'demo',
    '--style=tailwind',
  ]);
});

test('without a scaffold module there is no scaffold command', () => {
  const modules = select(repo({ plain: {} }), ['plain']);

  assert.equal(scaffoldCommand(modules, ANSWERS, new Set()), undefined);
});

test('the scaffold capability is derived from the module that declares one', () => {
  const withScaffold = select(repo({ 'framework-angular': angular }), ['framework-angular']);
  const without = select(repo({ plain: {} }), ['plain']);

  assert.ok(capabilitiesFor(withScaffold, undefined).has('scaffold'));
  assert.ok(!capabilitiesFor(without, undefined).has('scaffold'));
});

test('a project has only one scaffold', () => {
  const root = repo({ 'framework-angular': angular, 'framework-nest': { ...angular, provides: ['framework:nest'] } });

  assert.throws(
    () => select(root, ['framework-angular', 'framework-nest']),
    (error) => error instanceof CanonError && error.code === 'SCAFFOLD_DOUBLE',
  );
});

test('post commands run in kind order, and only the ones whose conditions are met', () => {
  const root = repo({
    'components-material': {
      commands: [{ run: ['pnpm', 'exec', 'ng', 'add', 'material'], requires: ['framework:angular'] }],
    },
    'framework-angular': { ...angular, commands: [{ run: ['echo', '{{projectName}}'] }] },
    core: {
      kind: 'core',
      commands: [{ run: ['pnpm', 'install'] }, { run: ['node', 'bare.js'], unless: ['scaffold'] }],
    },
  });
  const modules = select(root, ['components-material', 'framework-angular', 'core']);

  assert.deepEqual(postCommands(modules, ANSWERS, capabilitiesFor(modules, undefined)), [
    ['pnpm', 'install'],
    ['echo', 'demo'],
    ['pnpm', 'exec', 'ng', 'add', 'material'],
  ]);
});

test('a command in the finish stage runs after all the others, whatever the kind of its module', () => {
  const root = repo({
    core: {
      kind: 'core',
      commands: [{ run: ['pnpm', 'install'] }, { run: ['biome', 'write'], stage: 'finish' }],
    },
    addon: { commands: [{ run: ['ng', 'add', 'material'] }] },
  });
  const modules = select(root, ['core', 'addon']);

  assert.deepEqual(postCommands(modules, ANSWERS, new Set()), [
    ['pnpm', 'install'],
    ['ng', 'add', 'material'],
    ['biome', 'write'],
  ]);
});

test('a command marked afterState is left out of postCommands and returned by afterStateCommands instead', () => {
  const root = repo({
    core: {
      kind: 'core',
      commands: [
        { run: ['pnpm', 'install'] },
        { run: ['git', 'add', '-A'], afterState: true },
        { run: ['git', 'commit', '-m', '{{projectName}}'], afterState: true, mayFail: true },
      ],
    },
  });
  const modules = select(root, ['core']);
  const capabilities = capabilitiesFor(modules, undefined);

  assert.deepEqual(postCommands(modules, ANSWERS, capabilities), [['pnpm', 'install']]);
  assert.deepEqual(afterStateCommands(modules, ANSWERS, capabilities), [
    { run: ['git', 'add', '-A'], mayFail: false },
    { run: ['git', 'commit', '-m', 'demo'], mayFail: true },
  ]);
});

test('removals list the scaffolder files that canon replaces', () => {
  const root = repo({
    'framework-angular': angular,
    core: { kind: 'core', remove: [{ path: '.prettierrc' }, { path: 'bare.txt', unless: ['scaffold'] }] },
  });
  const modules = select(root, ['framework-angular', 'core']);

  assert.deepEqual(removals(modules, ANSWERS, capabilitiesFor(modules, undefined)), ['.prettierrc']);
});

test('the manifest rejects a malformed alsoInstalls field', () => {
  const invalid = (manifest: Record<string, unknown>): void => {
    assert.throws(
      () => loadModules(repo({ bad: manifest })),
      (error) => error instanceof CanonError && error.code === 'MODULE_INVALID',
    );
  };

  invalid({ alsoInstalls: 'typescript' });
  invalid({ alsoInstalls: { '@angular/build': 22 } });
  invalid({ alsoInstalls: { '@angular/build': '' } });
  invalid({ alsoInstalls: { '@angular/build': { version: '1' } } });
});

test('the manifest rejects a malformed resolvedVersion field', () => {
  const invalid = (manifest: Record<string, unknown>): void => {
    assert.throws(
      () => loadModules(repo({ bad: manifest })),
      (error) => error instanceof CanonError && error.code === 'MODULE_INVALID',
    );
  };

  invalid({ resolvedVersion: 'framework:angular' });
  invalid({ resolvedVersion: {} });
  invalid({ resolvedVersion: { by: 7 } });
});

test('the manifest rejects malformed scaffold, scaffoldArgs, commands and remove', () => {
  const invalid = (manifest: Record<string, unknown>): void => {
    assert.throws(
      () => loadModules(repo({ bad: manifest })),
      (error) => error instanceof CanonError && error.code === 'MODULE_INVALID',
    );
  };

  invalid({ kind: 'foundation', scaffold: { run: 'ng new' } });
  invalid({ kind: 'foundation', scaffold: { run: [] } });
  invalid({ kind: 'foundation', scaffold: {} });
  invalid({ kind: 'addon', scaffold: { run: ['ng', 'new'] } });
  invalid({ scaffoldArgs: [{ args: '--style=css' }] });
  invalid({ scaffoldArgs: 'nope' });
  invalid({ commands: [{ run: [] }] });
  invalid({ commands: [{ run: ['pnpm', 'install'], stage: 'later' }] });
  invalid({ commands: [{ run: ['pnpm', 'install'], unless: 'scaffold' }] });
  invalid({ remove: [{ path: '' }] });
  invalid({ remove: ['.prettierrc'] });
});

test('commands run by stage whatever the order the modules were chosen in', () => {
  const root = repo({
    aaa: { commands: [{ run: ['derive-a'], stage: 'derive' }, { run: ['setup-a'] }] },
    zzz: { commands: [{ run: ['generate-z'], stage: 'generate' }, { run: ['setup-z'] }] },
    core: { kind: 'core', commands: [{ run: ['finish-core'], stage: 'finish' }] },
  });
  const expected = [['setup-a'], ['setup-z'], ['generate-z'], ['derive-a'], ['finish-core']];

  for (const ids of [
    ['aaa', 'zzz', 'core'],
    ['zzz', 'core', 'aaa'],
    ['core', 'zzz', 'aaa'],
  ]) {
    assert.deepEqual(postCommands(select(root, ids), ANSWERS, new Set()), expected, ids.join(','));
  }
});
