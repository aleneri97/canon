import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFromSelection } from '../src/commands.ts';
import { ERROR_CODE } from '../src/constants.ts';
import { CanonError } from '../src/core.ts';
import type { VersionManifest } from '../src/versions.ts';
import { compatError, resolveVersions } from '../src/versions.ts';
import { fixtureRoot } from './fixtures.ts';

const entry = (resolved: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  channel: 'latest-stable',
  source: 'npm',
  resolved,
  resolvedAt: '2026-09-24',
  ...extra,
});

const constraint = (name: string, range: string, from = 'lib'): Record<string, unknown> => ({
  package: name,
  range,
  from,
  version: '1.0.0',
  reason: `${from} requires ${name} ${range}`,
  derivedAt: '2026-09-24',
});

const manifest = (extra: Record<string, unknown> = {}): VersionManifest =>
  ({
    schemaVersion: 1,
    runtime: { node: entry('24') },
    packageManager: { name: 'pnpm', ...entry('12.6.0') },
    packages: {
      typescript: entry('7.0.2', { templateValue: 'typescriptVersion', candidates: ['6.0.3', '5.9.3'] }),
      '@angular/cli': entry('22.2.0', { templateValue: 'angularCliVersion' }),
    },
    holds: {},
    ...extra,
  }) as unknown as VersionManifest;

test('the highest version every chosen module accepts wins, and a module that was not chosen does not count', () => {
  const versions = manifest({
    constraints: {
      angular: [constraint('typescript', '>=6.0 <6.1', '@angular/build')],
      storybook: [constraint('typescript', '^4.9.0 || ^5.0.0 || ^6.0.0', '@storybook/angular')],
      other: [constraint('typescript', '>=7')],
    },
  });

  const both = resolveVersions(['angular', 'storybook'], versions);
  assert.equal(both.picks.typescript, '6.0.3');
  assert.deepEqual(both.overrides, { typescriptVersion: '6.0.3' });
  assert.deepEqual(both.problems, []);

  const alone = resolveVersions(['storybook'], versions);
  assert.equal(alone.picks.typescript, '6.0.3', 'the highest of the candidates that storybook accepts');
  assert.equal(
    resolveVersions(['other'], versions).overrides.typescriptVersion,
    undefined,
    "canon's own number already fits",
  );
  assert.deepEqual(resolveVersions(['core'], versions), { picks: {}, overrides: {}, problems: [] });
});

test("it never goes above canon's own number, so a hold is not overridden", () => {
  const held = manifest({ constraints: { m: [constraint('typescript', '>=5')] } });
  held.packages.typescript = {
    ...held.packages.typescript,
    resolved: '6.0.3',
    candidates: ['7.0.2', '6.0.3'],
  } as never;

  assert.equal(resolveVersions(['m'], held).picks.typescript, '6.0.3');
});

test('a combination nothing satisfies is a problem that names every module and range', () => {
  const versions = manifest({
    constraints: {
      angular: [constraint('typescript', '>=6.0 <6.1', '@angular/build')],
      modern: [constraint('typescript', '>=7', 'modern-lib')],
    },
  });
  const [problem] = resolveVersions(['angular', 'modern'], versions).problems;

  assert.equal(problem?.package, 'typescript');
  assert.deepEqual(
    problem?.wants.map((want) => want.module),
    ['angular', 'modern'],
  );
  const message = problem === undefined ? '' : compatError(problem).message;
  assert.match(message, /typescript/);
  assert.match(message, /angular \(@angular\/build\) wants >=6\.0 <6\.1/);
  assert.match(message, /modern \(modern-lib\) wants >=7/);
  assert.equal(problem === undefined ? '' : compatError(problem).code, ERROR_CODE.COMPAT_UNSATISFIED);
});

test('an @angular/* package is checked against the version its CLI installs, and cannot be chosen', () => {
  const versions = manifest({
    constraints: {
      fits: [constraint('@angular/core', '^22.0.0')],
      late: [constraint('@angular/core', '^23.0.0', 'wrapper')],
    },
  });

  assert.deepEqual(resolveVersions(['fits'], versions), {
    picks: { '@angular/core': '22.2.0' },
    overrides: {},
    problems: [],
  });
  assert.equal(resolveVersions(['late'], versions).problems[0]?.package, '@angular/core');
});

function inWorkDir<T>(body: (work: string) => T): T {
  const previous = process.cwd();
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'canon-compat-')));
  process.chdir(work);
  try {
    return body(work);
  } finally {
    process.chdir(previous);
  }
}

function repo(versions: VersionManifest): string {
  const root = fixtureRoot(
    {
      core: {
        kind: 'core',
        provides: ['lang:typescript'],
        files: [{ path: 'package.json', blocks: ['deps.json'], assemble: 'json', mode: 'merged' }],
      },
      angular: { kind: 'foundation', provides: ['ui'] },
      modern: { requires: ['ui'] },
    },
    [],
  );
  for (const [module, body] of [['core', '{ "devDependencies": { "typescript": "{{typescriptVersion}}" } }']]) {
    mkdirSync(join(root, 'modules', module as string, 'blocks'), { recursive: true });
    writeFileSync(join(root, 'modules', module as string, 'blocks', 'deps.json'), body as string);
  }
  writeFileSync(join(root, 'versions.json'), JSON.stringify(versions));
  return root;
}

const selection = (modules: string[]): Parameters<typeof createFromSelection>[2] => ({
  recipe: 'test',
  topology: 'single-app',
  modules,
  answers: { projectName: 'demo', rigor: 'experiment', typescriptVersion: '7.0.2' },
});

test('create writes the version the choice settled on, and records it', () => {
  const versions = manifest({ constraints: { angular: [constraint('typescript', '>=6.0 <6.1', '@angular/build')] } });

  inWorkDir((work) => {
    createFromSelection(repo(versions), 'demo', selection(['core', 'angular']), {
      dryRun: false,
      run: () => undefined,
    });

    const pkg = JSON.parse(readFileSync(join(work, 'demo/package.json'), 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    assert.equal(pkg.devDependencies.typescript, '6.0.3');
    const state = JSON.parse(readFileSync(join(work, 'demo/.canon.json'), 'utf8')) as {
      answers: Record<string, string>;
    };
    assert.equal(state.answers.typescriptVersion, '6.0.3');
  });
});

test('a combination nothing satisfies stops create before it writes anything', () => {
  const versions = manifest({
    constraints: {
      angular: [constraint('typescript', '>=6.0 <6.1', '@angular/build')],
      modern: [constraint('typescript', '>=7', 'modern-lib')],
    },
  });

  inWorkDir((work) => {
    assert.throws(
      () =>
        createFromSelection(repo(versions), 'demo', selection(['core', 'angular', 'modern']), {
          dryRun: false,
          run: () => undefined,
        }),
      (error) => error instanceof CanonError && error.code === ERROR_CODE.COMPAT_UNSATISFIED,
    );
    assert.equal(existsSync(join(work, 'demo')), false);
  });
});
