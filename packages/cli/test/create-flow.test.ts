import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFromSelection, update } from '../src/commands.ts';
import { ERROR_CODE } from '../src/constants.ts';
import { CanonError, hashContent } from '../src/core.ts';
import type { Runner } from '../src/engine.ts';
import { fixtureRoot } from './fixtures.ts';

type Call = { cwd: string; argv: string[] };

const VERSIONS = {
  schemaVersion: 1,
  runtime: { node: { channel: 'lts-active', source: 'test', resolved: '24', resolvedAt: '2026-09-21' } },
  packageManager: {
    name: 'pnpm',
    channel: 'latest-stable',
    source: 'test',
    resolved: '11.6.0',
    resolvedAt: '2026-09-21',
  },
  packages: {},
  holds: {},
};

const write = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

// A canon repo with a core module that owns package.json and a foundation that brings a scaffold.
function repo(withScaffold: boolean): string {
  const root = fixtureRoot(
    {
      core: {
        kind: 'core',
        provides: ['lang:typescript'],
        files: [
          {
            path: 'package.json',
            blocks: [{ name: 'deps.json', keepExisting: true }, 'scripts.json'],
            assemble: 'json',
            mode: 'merged',
          },
          { path: '.gitignore', blocks: ['ignore.txt'], assemble: 'lines', mode: 'merged' },
          { path: 'README.md', template: 'readme.tpl', mode: 'seeded' },
        ],
        commands: [{ run: ['pnpm', 'install'] }],
        remove: [{ path: '.prettierrc' }],
      },
      ...(withScaffold
        ? {
            framework: {
              kind: 'foundation',
              provides: ['framework:x'],
              scaffold: { run: ['ng', 'new', '{{projectName}}'] },
              files: [{ path: 'package.json', blocks: ['scripts.json'], assemble: 'json', mode: 'merged' }],
            },
          }
        : {}),
    },
    [],
  );
  write(join(root, 'versions.json'), JSON.stringify(VERSIONS));
  write(join(root, 'modules/core/blocks/deps.json'), '{ "devDependencies": { "typescript": "7.0.2", "knip": "6" } }');
  write(join(root, 'modules/core/blocks/scripts.json'), '{ "scripts": { "test": "node --test" } }');
  write(join(root, 'modules/core/blocks/ignore.txt'), 'node_modules/\n.env\n');
  write(join(root, 'modules/core/files/readme.tpl'), '# {{projectName}} from canon\n');
  if (withScaffold) {
    write(join(root, 'modules/framework/blocks/scripts.json'), '{ "scripts": { "test": "ng test --no-watch" } }');
  }
  return root;
}

// The runner stands in for the real programs: `ng new` writes a scaffold, `pnpm install` reformats package.json.
function stubRunner(calls: Call[], options: { failOn?: string } = {}): Runner {
  return (cwd, argv) => {
    calls.push({ cwd, argv });
    if (argv[0] === options.failOn) throw new Error(`stub: ${argv[0]} failed`);
    if (argv[0] === 'ng') {
      const app = join(cwd, argv[2] ?? '');
      write(join(app, 'package.json'), '{ "name": "demo", "devDependencies": { "typescript": "~6.0.2" } }');
      write(join(app, '.prettierrc'), '{}');
      write(join(app, '.gitignore'), '# ng\n/dist\nnode_modules/\n');
      write(join(app, 'README.md'), '# scaffold readme\n');
    }
    if (argv[0] === 'pnpm') {
      const target = join(cwd, 'package.json');
      writeFileSync(target, `${readFileSync(target, 'utf8').trimEnd()}\n\n`);
    }
  };
}

const selection = (modules: string[]): Parameters<typeof createFromSelection>[2] => ({
  recipe: 'test',
  topology: 'single-app',
  modules,
  answers: { projectName: 'demo', rigor: 'experiment' },
});

function inWorkDir<T>(body: (work: string) => T): T {
  const previous = process.cwd();
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'canon-flow-')));
  process.chdir(work);
  try {
    return body(work);
  } finally {
    process.chdir(previous);
  }
}

const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8'));

test('create scaffolds first, lays canon on top, then runs the commands', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), {
      dryRun: false,
      run: stubRunner(calls),
    });

    assert.deepEqual(calls, [
      { cwd: work, argv: ['ng', 'new', 'demo'] },
      { cwd: join(work, 'demo'), argv: ['pnpm', 'install'] },
    ]);

    const pkg = readJson(join(work, 'demo/package.json'));
    assert.deepEqual(pkg.devDependencies, { typescript: '~6.0.2', knip: '6' }, 'the scaffolder keeps what it pinned');
    assert.deepEqual(pkg.scripts, { test: 'ng test --no-watch' }, 'the foundation overrides the core');
    assert.equal(pkg.name, 'demo', 'what only the scaffolder wrote survives');
    assert.equal(existsSync(join(work, 'demo/.prettierrc')), false, 'removed files are gone');
    assert.equal(readFileSync(join(work, 'demo/README.md'), 'utf8'), '# demo from canon\n');
    assert.equal(readFileSync(join(work, 'demo/.gitignore'), 'utf8'), '# ng\n/dist\nnode_modules/\n.env\n');
  });
});

test('only the scaffolder runs unattended, so a later pnpm install is never frozen', () => {
  inWorkDir(() => {
    const unattended: Record<string, boolean | undefined> = {};
    const run: Runner = (cwd, argv, options) => {
      unattended[argv[0] ?? ''] = options?.unattended;
      stubRunner([])(cwd, argv, options);
    };
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), { dryRun: false, run });

    assert.equal(unattended.ng, true);
    assert.equal(unattended.pnpm, false);
  });
});

test('.canon.json records the hashes of the files as the commands left them', () => {
  inWorkDir((work) => {
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), { dryRun: false, run: stubRunner([]) });

    const state = readJson(join(work, 'demo/.canon.json')) as { files: Record<string, { hash: string }> };
    const onDisk = readFileSync(join(work, 'demo/package.json'), 'utf8');

    assert.ok(onDisk.endsWith('\n\n'), 'the stub reformatted the file after canon wrote it');
    assert.equal(state.files['package.json']?.hash, hashContent(onDisk));
  });
});

test('without a scaffold create only writes files and runs the commands', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(repo(false), 'demo', selection(['core']), { dryRun: false, run: stubRunner(calls) });

    assert.deepEqual(calls, [{ cwd: join(work, 'demo'), argv: ['pnpm', 'install'] }]);
    assert.deepEqual(readJson(join(work, 'demo/package.json')).devDependencies, { typescript: '7.0.2', knip: '6' });
  });
});

test('a dry run runs nothing and writes nothing', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), { dryRun: true, run: stubRunner(calls) });

    assert.deepEqual(calls, []);
    assert.equal(existsSync(join(work, 'demo')), false);
  });
});

test('if a command fails there is no .canon.json, so the half-made project is not taken for a finished one', () => {
  inWorkDir((work) => {
    assert.throws(() =>
      createFromSelection(repo(true), 'demo', selection(['core', 'framework']), {
        dryRun: false,
        run: stubRunner([], { failOn: 'pnpm' }),
      }),
    );

    assert.equal(existsSync(join(work, 'demo/.canon.json')), false);
  });
});

test('update on a scaffolded project keeps what the scaffolder wrote', () => {
  inWorkDir((work) => {
    const root = repo(true);
    createFromSelection(root, 'demo', selection(['core', 'framework']), { dryRun: false, run: stubRunner([]) });
    const before = readJson(join(work, 'demo/package.json'));
    const ignoreBefore = readFileSync(join(work, 'demo/.gitignore'), 'utf8');

    process.chdir(join(work, 'demo'));
    update(root, { dryRun: false });

    assert.deepEqual(readJson(join(work, 'demo/package.json')), before);
    assert.equal(readFileSync(join(work, 'demo/.gitignore'), 'utf8'), ignoreBefore);
  });
});

// A core module whose last two commands are `afterState`, like core-quality's first commit.
function repoWithAfterState(): string {
  const root = fixtureRoot(
    {
      core: {
        kind: 'core',
        commands: [
          { run: ['pnpm', 'install'] },
          { run: ['git', 'add', '-A'], afterState: true },
          { run: ['git', 'commit', '-m', '{{projectName}}'], afterState: true, mayFail: true },
        ],
      },
    },
    [],
  );
  write(join(root, 'versions.json'), JSON.stringify(VERSIONS));
  return root;
}

test('afterState commands run once .canon.json is on disk, so a commit among them captures it', () => {
  inWorkDir((work) => {
    const seenStateAt: Record<string, boolean> = {};
    const run: Runner = (cwd, argv) => {
      seenStateAt[argv.join(' ')] = existsSync(join(cwd, '.canon.json'));
    };

    createFromSelection(repoWithAfterState(), 'demo', selection(['core']), { dryRun: false, run });

    assert.equal(seenStateAt['pnpm install'], false, 'a regular command runs before the state is written');
    assert.equal(seenStateAt['git add -A'], true, 'afterState commands run once .canon.json exists');
    assert.equal(seenStateAt['git commit -m demo'], true);
    assert.equal(existsSync(join(work, 'demo/.canon.json')), true);
  });
});

test('an afterState command marked mayFail only warns: create still finishes and .canon.json stays', () => {
  inWorkDir((work) => {
    const run: Runner = (_cwd, argv) => {
      if (argv[0] === 'git' && argv[1] === 'commit') throw new Error('no git identity configured');
    };

    createFromSelection(repoWithAfterState(), 'demo', selection(['core']), { dryRun: false, run });

    assert.equal(existsSync(join(work, 'demo/.canon.json')), true);
  });
});

test('an afterState command without mayFail still stops create like any other command', () => {
  inWorkDir(() => {
    const run: Runner = (_cwd, argv) => {
      if (argv[0] === 'git' && argv[1] === 'add') throw new Error('git add failed');
    };

    assert.throws(() => createFromSelection(repoWithAfterState(), 'demo', selection(['core']), { dryRun: false, run }));
  });
});

// A scaffolder that fails its first `failures` runs, leaving a stray file: with an error, or exiting 0 as create-hono does
// when its own prompt closes with no one to answer it.
function flakyScaffold(calls: Call[], failures: number, how: 'silent' | 'error'): Runner {
  let runs = 0;
  return (cwd, argv, options) => {
    if (argv[0] === 'ng' && runs < failures) {
      runs += 1;
      calls.push({ cwd, argv });
      write(join(cwd, argv[2] ?? '', 'half-written.txt'), 'left by a failed attempt\n');
      if (how === 'error') throw new Error('stub: ng failed');
      return;
    }
    stubRunner(calls)(cwd, argv, options);
  };
}

const commandsRun = (calls: Call[]): string[] => calls.map((call) => call.argv.join(' '));

test('a scaffold that exits without writing its package.json runs once more, from an empty folder', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), {
      dryRun: false,
      run: flakyScaffold(calls, 1, 'silent'),
    });

    assert.deepEqual(commandsRun(calls), ['ng new demo', 'ng new demo', 'pnpm install']);
    assert.equal(existsSync(join(work, 'demo/half-written.txt')), false, 'what the failed attempt left is gone');
    assert.equal(existsSync(join(work, 'demo/.canon.json')), true);
  });
});

test('a scaffold that exits with an error runs once more too', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(repo(true), 'demo', selection(['core', 'framework']), {
      dryRun: false,
      run: flakyScaffold(calls, 1, 'error'),
    });

    assert.deepEqual(commandsRun(calls), ['ng new demo', 'ng new demo', 'pnpm install']);
    assert.equal(existsSync(join(work, 'demo/.canon.json')), true);
  });
});

test('a scaffold that never writes its package.json stops create, naming the command', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    assert.throws(
      () =>
        createFromSelection(repo(true), 'demo', selection(['core', 'framework']), {
          dryRun: false,
          run: flakyScaffold(calls, 2, 'silent'),
        }),
      (error) =>
        error instanceof CanonError &&
        error.code === ERROR_CODE.SCAFFOLD_EMPTY &&
        error.message.includes('ng new demo'),
    );
    assert.deepEqual(commandsRun(calls), ['ng new demo', 'ng new demo'], 'once, once more, and nothing after it');
    assert.equal(existsSync(join(work, 'demo/.canon.json')), false);
  });
});

// A monorepo whose only app is a scaffolded web app.
function monorepoRepo(): string {
  const root = fixtureRoot(
    {
      core: { kind: 'core', provides: ['lang:typescript'] },
      web: { kind: 'foundation', provides: ['ui'], app: 'web', scaffold: { run: ['ng', 'new', '{{appName}}'] } },
    },
    [],
  );
  write(join(root, 'versions.json'), JSON.stringify(VERSIONS));
  return root;
}

test('in a monorepo the retry starts with no app folder, as the first attempt did', () => {
  inWorkDir((work) => {
    const calls: Call[] = [];
    createFromSelection(
      monorepoRepo(),
      'demo',
      { ...selection(['core', 'web']), topology: 'monorepo' },
      { dryRun: false, run: flakyScaffold(calls, 1, 'silent') },
    );

    assert.deepEqual(commandsRun(calls), ['ng new web', 'ng new web']);
    assert.equal(existsSync(join(work, 'demo/apps/web/half-written.txt')), false);
    assert.equal(existsSync(join(work, 'demo/apps/web/package.json')), true);
  });
});
