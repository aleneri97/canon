import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { baseAnswers, type Selection } from '../src/commands.ts';
import type { Checker } from '../src/engine.ts';
import { runCheck } from '../src/engine.ts';
import { doctor, prepareMachine } from '../src/machine-flow.ts';
import { fixtureRoot } from './fixtures.ts';

const platform = process.platform;

const TOOL = (extra: Record<string, unknown> = {}) => ({
  kind: 'machine',
  label: 'Tool',
  machine: {
    bin: 'tool',
    check: ['tool', '--version'],
    scope: 'project',
    install: { [platform]: ['brew', 'install', 'tool'] },
    setup: ['tool', 'setup'],
    ...extra,
  },
});

function catalog(auto: boolean): { root: string; selection: Selection } {
  const root = fixtureRoot(
    {
      core: { kind: 'core', provides: ['lang:typescript'] },
      tool: { ...TOOL(), ...(auto ? { auto: true } : { category: 'agents-x' }) },
    },
    auto ? [] : [{ id: 'agents-x', title: 'X', area: 'agents', order: 1, preselected: false }],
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
  return {
    root,
    selection: {
      recipe: 'r',
      topology: 'single-app',
      modules: auto ? ['core'] : ['core', 'tool'],
      answers: baseAnswers(root, 'demo'),
    },
  };
}

// The tool is missing until "brew install tool" has run.
function machineWithInstall() {
  const ran: string[] = [];
  let installed = false;
  const check: Checker = () => (installed ? { ok: true, output: 'tool 2.0.0' } : { ok: false, output: '' });
  const run = (_cwd: string, argv: string[]): void => {
    ran.push(argv.join(' '));
    if (argv[0] === 'brew') installed = true;
  };
  return { ran, check, run };
}

test('without a way to ask, a missing tool is only reported: nothing is installed', async () => {
  const { root, selection } = catalog(true);
  const { ran, check, run } = machineWithInstall();

  const prepared = await prepareMachine(root, selection, { dryRun: false, check, run, ask: undefined });

  assert.deepEqual(prepared.report.tool, { found: false });
  assert.deepEqual(ran, []);
});

test('"install now" runs the install and then the setup, checks again, and records the new state', async () => {
  const { root, selection } = catalog(true);
  const { ran, check, run } = machineWithInstall();

  const prepared = await prepareMachine(root, selection, { dryRun: false, check, run, ask: async () => 'install' });

  assert.deepEqual(ran, ['brew install tool', 'tool setup']);
  assert.deepEqual(prepared.report.tool, { found: true, version: '2.0.0' });
});

test('an install command is rendered with the answers before it is shown or run, so a tool is fetched at a checked release', async () => {
  const { root, selection } = catalog(true);
  const { ran, check, run } = machineWithInstall();
  const offered: string[] = [];
  const versioned = { ...selection, answers: { ...selection.answers, toolVersion: '2.0.0' } };
  const file = join(root, 'modules', 'tool', 'module.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.machine.install = { [platform]: ['brew', 'install', 'tool@{{toolVersion}}'] };
  writeFileSync(file, JSON.stringify(manifest));

  await prepareMachine(root, versioned, {
    dryRun: false,
    check,
    run,
    ask: async (offer) => {
      offered.push(offer.command?.join(' ') ?? '');
      return 'install';
    },
  });

  assert.deepEqual(offered, ['brew install tool@2.0.0']);
  assert.deepEqual(ran, ['brew install tool@2.0.0', 'tool setup']);
});

test('"continue without it" keeps the tool and installs nothing; "deselect" drops a chosen tool from the project', async () => {
  const { root, selection } = catalog(false);
  const { ran, check, run } = machineWithInstall();

  const kept = await prepareMachine(root, selection, { dryRun: false, check, run, ask: async () => 'continue' });
  assert.deepEqual(kept.selection.modules, ['core', 'tool']);
  assert.deepEqual(ran, []);

  const dropped = await prepareMachine(root, selection, { dryRun: false, check, run, ask: async () => 'deselect' });
  assert.deepEqual(dropped.selection.modules, ['core']);
  assert.equal(dropped.report.tool, undefined);
});

test('an automatic tool cannot be deselected, and a dry run never asks or installs', async () => {
  const { root, selection } = catalog(true);
  const { ran, check, run } = machineWithInstall();
  const offers: boolean[] = [];

  await prepareMachine(root, selection, {
    dryRun: false,
    check,
    run,
    ask: async (offer) => {
      offers.push(offer.deselectable);
      return 'continue';
    },
  });
  assert.deepEqual(offers, [false]);

  await prepareMachine(root, selection, { dryRun: true, check, run, ask: async () => 'install' });
  assert.deepEqual(ran, []);
});

test('a failing install warns and create goes on with the tool still missing', async () => {
  const { root, selection } = catalog(true);
  const failing = (): void => {
    throw new Error('brew is not installed');
  };

  const prepared = await prepareMachine(root, selection, {
    dryRun: false,
    check: () => ({ ok: false, output: '' }),
    run: failing,
    ask: async () => 'install',
  });

  assert.deepEqual(prepared.report.tool, { found: false });
});

function project(recorded: Record<string, unknown>, modules: string[]): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'canon-doctor-')));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '.canon.json'),
    JSON.stringify({
      canonVersion: '0',
      createdAt: '',
      updatedAt: '',
      recipe: 'r',
      topology: 't',
      answers: {},
      modules,
      files: {},
      ejected: [],
      machine: recorded,
    }),
  );
  return dir;
}

function inProject<T>(dir: string, body: () => T): T {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return body();
  } finally {
    process.chdir(previous);
  }
}

test('doctor re-runs the recorded checks: healthy is 0, a tool that vanished is 1, no project is 1', () => {
  const { root } = catalog(true);
  const dir = project({ tool: { found: true, version: '2.0.0' } }, ['core', 'tool']);

  assert.equal(
    inProject(dir, () => doctor(root, { check: () => ({ ok: true, output: 'tool 2.0.0' }) })),
    0,
  );
  assert.equal(
    inProject(dir, () => doctor(root, { check: () => ({ ok: false, output: '' }) })),
    1,
  );

  const empty = realpathSync(mkdtempSync(join(tmpdir(), 'canon-doctor-empty-')));
  assert.equal(
    inProject(empty, () => doctor(root)),
    1,
  );
});

test('doctor of a project with no machine tools says so and succeeds', () => {
  const { root } = catalog(true);

  assert.equal(
    inProject(project({}, ['core']), () => doctor(root)),
    0,
  );
});

test('runCheck reports a real binary with its output, and a missing one as not found, without throwing', () => {
  assert.equal(runCheck(['node', '--version']).ok, true);
  assert.match(runCheck(['node', '--version']).output, /^v\d+\./);
  assert.deepEqual(runCheck(['canon-no-such-binary', '--version']), { ok: false, output: '' });
});
