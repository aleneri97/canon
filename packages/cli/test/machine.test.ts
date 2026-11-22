import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, createFromSelection } from '../src/commands.ts';
import { CanonError } from '../src/core.ts';
import type { Checker } from '../src/engine.ts';
import { checkMachineTools, describeMachine } from '../src/machine.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { EXAMPLE_ROOT, fixtureRoot } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);
const answers = baseAnswers(EXAMPLE_ROOT, 'demo', { packageManagerVersion: '12.6.0' });

const selected = (ids: string[]) => {
  const all = withAutoModules(ids, catalog, undefined);
  return resolveSelection(all, catalog, capabilitiesFor([], undefined));
};

const machine = (probes: Record<string, string | undefined>): Checker => {
  return (argv) => {
    const output = probes[argv[0] ?? ''];
    return output === undefined ? { ok: false, output: '' } : { ok: true, output };
  };
};

test('pnpm and gitleaks enter on their own; an agent tool only when chosen', () => {
  const ids = selected(['core-quality']).map((module) => module.id);
  assert.ok(ids.includes('machine-pnpm') && ids.includes('machine-gitleaks'));
  assert.ok(!ids.includes('code-graph-cbm'));
});

test('a missing tool says how to install it on this platform, or that there is no command', () => {
  const modules = selected(['core-quality']);
  const report = checkMachineTools(modules, answers, machine({}));

  const darwin = describeMachine(modules, report, 'darwin');
  assert.ok(darwin.every((line) => line.verdict === 'missing'));
  assert.match(darwin.find((line) => line.text.includes('Gitleaks'))?.hint ?? '', /install: brew install gitleaks/);
  assert.match(describeMachine(modules, report, 'plan9')[0]?.hint ?? '', /no install command/);

  const old = checkMachineTools(modules, answers, machine({ pnpm: '11.6.0', gitleaks: '8.30.1' }));
  assert.match(
    describeMachine(modules, old, 'darwin').find((line) => line.verdict === 'outdated')?.hint ?? '',
    /upgrade: brew upgrade pnpm/,
    'an outdated tool is upgraded, not installed again',
  );
});

test('a machine module needs a machine block, and only a machine module may carry one', () => {
  const invalid = (manifest: Record<string, unknown>): void => {
    assert.throws(
      () => loadModules(fixtureRoot({ bad: manifest }, [])),
      (error) => error instanceof CanonError && error.code === 'MODULE_INVALID',
    );
  };
  const block = { bin: 'x', check: ['x', '--version'], scope: 'project' };

  invalid({ kind: 'machine' });
  invalid({ kind: 'addon', machine: block });
  invalid({ kind: 'machine', machine: { ...block, scope: 'global' } });
  invalid({ kind: 'machine', machine: { ...block, check: 'x --version' } });
  invalid({ kind: 'machine', machine: { ...block, install: { darwin: 'brew install x' } } });
  invalid({ kind: 'robot' });
  assert.equal(loadModules(fixtureRoot({ ok: { kind: 'machine', machine: block } }, [])).get('ok')?.machine?.bin, 'x');
});

test('every machine tool in the catalog declares how to check it', () => {
  for (const module of catalog.values()) {
    if (module.kind === 'machine') assert.ok(module.machine?.check.length, module.id);
  }
});

test('create checks the tools before scaffolding, records what it found, and never installs anything', () => {
  const root = fixtureRoot(
    {
      core: { kind: 'core', provides: ['lang:typescript'] },
      tool: {
        kind: 'machine',
        auto: true,
        label: 'Tool',
        machine: {
          bin: 'tool',
          check: ['tool', '--version'],
          scope: 'project',
          install: { darwin: ['brew', 'install', 'tool'] },
        },
      },
    },
    [],
  );
  writeFileSync(
    join(root, 'versions.json'),
    JSON.stringify({
      schemaVersion: 1,
      runtime: {},
      packageManager: {
        name: 'pnpm',
        channel: 'latest-stable',
        source: 't',
        resolved: '1.0.0',
        resolvedAt: '2026-01-01',
      },
      packages: {},
      holds: {},
    }),
  );
  const previous = process.cwd();
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'canon-machine-')));
  process.chdir(work);
  try {
    const order: string[] = [];
    const check: Checker = (argv) => {
      order.push(`check ${argv[0]}`);
      return { ok: true, output: 'tool 3.2.1' };
    };
    createFromSelection(
      root,
      'demo',
      { recipe: 'r', topology: 'single-app', modules: ['core'], answers: baseAnswers(root, 'demo') },
      { dryRun: false, check, run: (_cwd, argv) => void order.push(`run ${argv[0]}`) },
    );

    const state = JSON.parse(readFileSync(join(work, 'demo/.canon.json'), 'utf8'));
    assert.deepEqual(state.machine, { tool: { found: true, version: '3.2.1' } });
    assert.deepEqual(order, ['check tool'], 'the probe ran, and nothing else was executed');
  } finally {
    process.chdir(previous);
  }
});
