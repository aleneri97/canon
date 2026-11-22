import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BACKUP_SUFFIX, ENCODING, ERROR_CODE } from '../src/constants.ts';
import { CanonError, hashContent, safeJoin } from '../src/core.ts';
import type { PlannedFile, ProjectState } from '../src/engine.ts';
import {
  apply,
  buildState,
  childEnv,
  ensureDestination,
  mergeLines,
  projectReader,
  removeFiles,
  restoreCatalogFiles,
  runCommand,
  runLogged,
  writeCatalogFiles,
} from '../src/engine.ts';

const FILE_NAME = 'file.txt';
const MODULE_ID = 'sample';

const sandbox = (): string => mkdtempSync(join(tmpdir(), 'canon-'));
const readText = (path: string): string => readFileSync(path, ENCODING);

const file = (overrides: Partial<PlannedFile> = {}): PlannedFile => ({
  path: FILE_NAME,
  mode: 'managed',
  module: MODULE_ID,
  content: 'new\n',
  ...overrides,
});

const previousState = (hash: string): ProjectState => ({
  canonVersion: '0.1.0',
  createdAt: '',
  updatedAt: '',
  recipe: 'base',
  topology: 'single-app',
  answers: {},
  modules: [MODULE_ID],
  files: { [FILE_NAME]: { module: MODULE_ID, mode: 'managed', hash } },
  ejected: [],
});

test('safeJoin rejects paths that escape the project', () => {
  assert.throws(() => safeJoin('/tmp/project', '../../etc/passwd'), CanonError);
  assert.equal(safeJoin('/tmp/project', 'src/app.ts'), '/tmp/project/src/app.ts');
});

test('a new file is created in any mode', () => {
  const dir = sandbox();
  const outcomes = apply({ destination: dir, plan: [file()], previous: undefined, dryRun: false });

  assert.equal(outcomes[0]?.action, 'created');
  assert.equal(readText(join(dir, FILE_NAME)), 'new\n');
});

test('managed is regenerated silently when untouched', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'old\n');

  const outcomes = apply({
    destination: dir,
    plan: [file()],
    previous: previousState(hashContent('old\n')),
    dryRun: false,
  });

  assert.equal(outcomes[0]?.action, 'regenerated');
  assert.equal(readText(join(dir, FILE_NAME)), 'new\n');
});

test('managed backs up your version when you edited it', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'edited by hand\n');

  const outcomes = apply({
    destination: dir,
    plan: [file()],
    previous: previousState(hashContent('old\n')),
    dryRun: false,
  });

  assert.equal(outcomes[0]?.action, 'backed-up-and-overwritten');
  assert.equal(readText(join(dir, `${FILE_NAME}${BACKUP_SUFFIX}`)), 'edited by hand\n');
  assert.equal(readText(join(dir, FILE_NAME)), 'new\n');
});

test('seeded is never touched once it exists', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'mine\n');

  const outcomes = apply({
    destination: dir,
    plan: [file({ mode: 'seeded' })],
    previous: undefined,
    dryRun: false,
  });

  assert.equal(outcomes[0]?.action, 'left-untouched');
  assert.equal(readText(join(dir, FILE_NAME)), 'mine\n');
});

test('linked writes nothing', () => {
  const dir = sandbox();

  const outcomes = apply({
    destination: dir,
    plan: [file({ mode: 'linked' })],
    previous: undefined,
    dryRun: false,
  });

  assert.equal(outcomes[0]?.action, 'package-managed');
  assert.equal(existsSync(join(dir, FILE_NAME)), false);
});

test('dry-run writes nothing', () => {
  const dir = sandbox();

  apply({ destination: dir, plan: [file()], previous: undefined, dryRun: true });

  assert.equal(existsSync(join(dir, FILE_NAME)), false);
});

test('merged keeps your lines and adds the new ones from canon', () => {
  const base = 'node_modules/\ndist/\n';
  const ours = 'node_modules/\ndist/\n.idea/\n';
  const theirs = 'node_modules/\ndist/\ncoverage/\n';

  const result = mergeLines(base, ours, theirs);

  assert.ok(result.text.includes('.idea/'), 'keeps your line');
  assert.ok(result.text.includes('coverage/'), "adds canon's line");
  assert.equal(result.changed, true);
});

test('merged removes what canon removed', () => {
  const base = 'a\nb\nc\n';
  const ours = 'a\nb\nc\nmine\n';
  const theirs = 'a\nc\n';

  const result = mergeLines(base, ours, theirs);

  assert.ok(!result.text.split('\n').includes('b'), 'removes what canon removed');
  assert.ok(result.text.includes('mine'), 'keeps your line');
});

test('state records the hash of what ended up on disk', () => {
  const dir = sandbox();
  const plan = [file()];

  apply({ destination: dir, plan, previous: undefined, dryRun: false });

  const state = buildState({
    previous: undefined,
    canonVersion: '0.1.0',
    recipe: 'base',
    topology: 'single-app',
    answers: {},
    modules: [MODULE_ID],
    plan,
    destination: dir,
  });

  assert.equal(state.files[FILE_NAME]?.hash, hashContent('new\n'));
});

test('writeCatalogFiles creates intermediate folders and writes the content', () => {
  const root = sandbox();

  writeCatalogFiles(root, [{ path: 'modules/charts-chartjs/module.json', content: '{}\n' }]);

  assert.equal(readText(join(root, 'modules/charts-chartjs/module.json')), '{}\n');
});

test('writeCatalogFiles with an escaping path writes none, not even the valid ones', () => {
  const root = sandbox();

  assert.throws(
    () =>
      writeCatalogFiles(root, [
        { path: 'modules/new/module.json', content: '{}\n' },
        { path: '../outside.json', content: '{}\n' },
      ]),
    (error: unknown) => error instanceof CanonError && error.code === ERROR_CODE.PATH_ESCAPE,
  );
  assert.equal(existsSync(join(root, 'modules/new/module.json')), false, 'half-written is worse than nothing');
});

test('restoreCatalogFiles restores what existed and deletes what was new, with its folders', () => {
  const root = sandbox();
  writeFileSync(join(root, 'existing.json'), 'original\n');

  const snapshot = writeCatalogFiles(root, [
    { path: 'existing.json', content: 'changed\n' },
    { path: 'modules/new/guide.md', content: 'new\n' },
  ]);
  restoreCatalogFiles(root, snapshot);

  assert.equal(readText(join(root, 'existing.json')), 'original\n');
  assert.equal(existsSync(join(root, 'modules')), false, 'leaves no empty folders');
});

const adopt = (dir: string, plan: PlannedFile[]): ReturnType<typeof apply> =>
  apply({ destination: dir, plan, previous: undefined, dryRun: false, adopt: true });

test('adopt replaces what the scaffolder wrote in every mode, with no backup', () => {
  const dir = sandbox();
  for (const name of ['managed.txt', 'merged.txt', 'seeded.txt']) writeFileSync(join(dir, name), 'scaffolder\n');

  const outcomes = adopt(
    dir,
    (['managed', 'merged', 'seeded'] as const).map((mode) => file({ path: `${mode}.txt`, mode })),
  );

  assert.deepEqual(
    outcomes.map((outcome) => outcome.action),
    ['normalized', 'normalized', 'normalized'],
  );
  assert.equal(readText(join(dir, 'managed.txt')), 'new\n');
  assert.equal(readText(join(dir, 'seeded.txt')), 'new\n');
  assert.equal(
    existsSync(join(dir, `managed.txt${BACKUP_SUFFIX}`)),
    false,
    'the scaffolder is not a person to protect',
  );
  assert.equal(existsSync(join(dir, '.canon', 'base')), false, 'create has nothing to update against yet');
});

test('outside create, applying a merged file remembers its base so the next update can still tell what you added', () => {
  const dir = sandbox();
  const plan = [file({ path: 'merged.txt', mode: 'merged', content: 'node_modules/\ndist/\n' })];

  apply({ destination: dir, plan, previous: undefined, dryRun: false });
  assert.equal(readText(join(dir, '.canon', 'base', 'merged.txt')), 'node_modules/\ndist/\n');

  writeFileSync(join(dir, 'merged.txt'), 'node_modules/\ndist/\n.idea/\n');
  const next = [file({ path: 'merged.txt', mode: 'merged', content: 'node_modules/\ndist/\ncoverage/\n' })];
  apply({ destination: dir, plan: next, previous: undefined, dryRun: false });

  const merged = readText(join(dir, 'merged.txt'));
  assert.ok(merged.includes('.idea/'), 'keeps the line you added');
  assert.ok(merged.includes('coverage/'), "adds canon's new line");
});

test('adopt leaves alone a file that already has the content canon wants', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'new\n');

  assert.equal(adopt(dir, [file()])[0]?.action, 'unchanged');
});

test('without adopt a seeded file that exists is still left alone', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'mine\n');

  const outcomes = apply({ destination: dir, plan: [file({ mode: 'seeded' })], previous: undefined, dryRun: false });

  assert.equal(outcomes[0]?.action, 'left-untouched');
  assert.equal(readText(join(dir, FILE_NAME)), 'mine\n');
});

test('adopt in a dry run writes nothing', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'scaffolder\n');

  const outcomes = apply({ destination: dir, plan: [file()], previous: undefined, dryRun: true, adopt: true });

  assert.equal(outcomes[0]?.action, 'normalized');
  assert.equal(readText(join(dir, FILE_NAME)), 'scaffolder\n');
});

test('a merged file assembled from JSON is rewritten whole, never merged line by line', () => {
  const dir = sandbox();
  const before = '{\n  "a": 1\n}\n';
  const after = '{\n  "a": 1,\n  "b": 2\n}\n';
  writeFileSync(join(dir, FILE_NAME), before);
  const plan = [file({ mode: 'merged', assemble: 'json', content: after })];

  const untouched = apply({ destination: dir, plan, previous: previousState(hashContent(before)), dryRun: false });

  assert.equal(untouched[0]?.action, 'regenerated');
  assert.equal(readText(join(dir, FILE_NAME)), after);
  assert.doesNotThrow(() => JSON.parse(readText(join(dir, FILE_NAME))));
});

test('a merged JSON file you edited by hand is backed up before canon rewrites it', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), '{ "edited": true }\n');
  const plan = [file({ mode: 'merged', assemble: 'json', content: '{\n  "a": 1\n}\n' })];

  const outcomes = apply({ destination: dir, plan, previous: previousState(hashContent('original\n')), dryRun: false });

  assert.equal(outcomes[0]?.action, 'backed-up-and-overwritten');
  assert.equal(readText(join(dir, `${FILE_NAME}${BACKUP_SUFFIX}`)), '{ "edited": true }\n');
});

test('ensureDestination creates the folder and its parents', () => {
  const dir = join(sandbox(), 'a', 'b');

  ensureDestination(dir);

  assert.ok(existsSync(dir));
});

test('removeFiles deletes files and folders, skips what is missing and refuses to leave the project', () => {
  const dir = sandbox();
  writeFileSync(join(dir, '.prettierrc'), '{}');
  ensureDestination(join(dir, '.vscode'));
  writeFileSync(join(dir, '.vscode', 'tasks.json'), '{}');

  removeFiles(dir, ['.prettierrc', '.vscode', 'never-existed.txt']);

  assert.equal(existsSync(join(dir, '.prettierrc')), false);
  assert.equal(existsSync(join(dir, '.vscode')), false);
  assert.throws(() => removeFiles(dir, ['../outside']), CanonError);
});

test('projectReader gives the content of a file, or undefined when it is not there', () => {
  const dir = sandbox();
  writeFileSync(join(dir, FILE_NAME), 'hello\n');
  const read = projectReader(dir);

  assert.equal(read(FILE_NAME), 'hello\n');
  assert.equal(read('missing.txt'), undefined);
  assert.throws(() => read('../outside'), CanonError);
});

test('runCommand runs the arguments in the given folder, with no shell involved', () => {
  const dir = sandbox();

  runCommand(dir, [
    process.execPath,
    '-e',
    "require('node:fs').writeFileSync('out.txt', process.argv[1] ?? '')",
    '$HOME; x',
  ]);

  assert.equal(readText(join(dir, 'out.txt')), '$HOME; x');
});

test('runCommand fails with COMMAND_FAILED on a non-zero exit and on a missing program', () => {
  const dir = sandbox();
  const failed = (error: unknown): boolean => error instanceof CanonError && error.code === ERROR_CODE.COMMAND_FAILED;

  assert.throws(
    () => runCommand(dir, [process.execPath, '-e', 'process.exit(3)']),
    (error) => failed(error) && /3/.test(String(error)),
  );
  assert.throws(() => runCommand(dir, ['canon-no-such-program']), failed);
});

test('runCommand sets CI only for an unattended command, so pnpm installs stay unfrozen', () => {
  const dir = sandbox();
  const previous = process.env.CI;
  delete process.env.CI;
  try {
    const probe = (name: string, options?: { unattended?: boolean }): string => {
      const script = `require('node:fs').writeFileSync(${JSON.stringify(name)}, String(process.env.CI))`;
      runCommand(dir, [process.execPath, '-e', script], options);
      return readText(join(dir, name));
    };

    assert.equal(probe('attended.txt'), 'undefined');
    assert.equal(probe('unattended.txt', { unattended: true }), 'true');
  } finally {
    if (previous !== undefined) process.env.CI = previous;
  }
});

test('a program that does not start gives null and leaves the process alive', async () => {
  const dir = sandbox();

  assert.equal(await runLogged(dir, ['canon-no-such-program'], join(dir, 'run.log'), 1000), null);
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('a program that outlives its timeout gives null and its output stays in the log', async () => {
  const dir = sandbox();
  const log = join(dir, 'run.log');

  assert.equal(await runLogged(dir, ['node', '-e', "console.log('hello');setTimeout(()=>{},60000)"], log, 1500), null);
  assert.match(readText(log), /hello/);
});

test('childEnv keeps what a tool needs, drops what a person exported for something else, and lets the caller add', () => {
  const source = {
    PATH: '/bin',
    HOME: '/home/a',
    LC_ALL: 'C',
    npm_config_registry: 'https://r.test',
    GITHUB_TOKEN: 'secret',
    SUPABASE_DATABASE_URL: 'secret',
    ANGULAR_TELEMETRY_DISABLED: '1',
    CANON_PASS_ENV: 'MY_KEY',
    MY_KEY: 'on purpose',
  };
  const env = childEnv(source, { LIVE_KEY: 'given' });

  assert.deepEqual(Object.keys(env).sort(), [
    'ANGULAR_TELEMETRY_DISABLED',
    'CANON_PASS_ENV',
    'HOME',
    'LC_ALL',
    'LIVE_KEY',
    'MY_KEY',
    'PATH',
    'npm_config_registry',
  ]);
  assert.equal(env.GITHUB_TOKEN, undefined);
});

test('a command does not see a token exported in the shell, but sees what it is given', async () => {
  const dir = sandbox();
  const previous = process.env.CANON_TEST_SECRET;
  process.env.CANON_TEST_SECRET = 'leak';
  try {
    const script =
      "require('node:fs').writeFileSync('out.txt', [process.env.CANON_TEST_SECRET, process.env.CANON_TEST_GIVEN].join('|'))";
    runCommand(dir, [process.execPath, '-e', script]);
    assert.equal(readText(join(dir, 'out.txt')), '|');

    await runLogged(dir, [process.execPath, '-e', script], join(dir, 'run.log'), 5000, { CANON_TEST_GIVEN: 'yes' });
    assert.equal(readText(join(dir, 'out.txt')), '|yes');
  } finally {
    if (previous === undefined) delete process.env.CANON_TEST_SECRET;
    else process.env.CANON_TEST_SECRET = previous;
  }
});

test('removeFiles refuses a path that is the whole project, and one that escapes it', () => {
  const dir = sandbox();
  writeFileSync(join(dir, 'keep.txt'), 'x');
  writeFileSync(join(dir, 'drop.txt'), 'x');

  for (const bad of ['.', './', 'a/..', '../outside']) {
    assert.throws(() => removeFiles(dir, ['drop.txt', bad]), CanonError, bad);
  }
  assert.equal(existsSync(join(dir, 'drop.txt')), true, 'nothing is removed when one path is refused');

  removeFiles(dir, ['drop.txt']);
  assert.equal(existsSync(join(dir, 'drop.txt')), false);
  assert.equal(existsSync(join(dir, 'keep.txt')), true);
});

// A parent that starts a child which would run for a minute, writes the child's pid and then does what `after` says.
const withGrandchild = (after: string): string => `
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  require('node:fs').writeFileSync('grandchild.pid', String(child.pid));
  ${after}`;

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const pidIn = (dir: string): number => Number(readText(join(dir, 'grandchild.pid')));

test('what a program left running when it ended is stopped, so the next one finds its port free', async () => {
  const dir = sandbox();
  const code = await runLogged(
    dir,
    [process.execPath, '-e', withGrandchild('setTimeout(() => process.exit(0), 300);')],
    join(dir, 'run.log'),
    10_000,
  );

  assert.equal(code, 0);
  assert.equal(isRunning(pidIn(dir)), false);
});

test('a timeout stops the whole group, not only the program in front', async () => {
  const dir = sandbox();
  const code = await runLogged(
    dir,
    [process.execPath, '-e', withGrandchild('setTimeout(() => {}, 60000);')],
    join(dir, 'run.log'),
    1500,
  );

  assert.equal(code, null);
  assert.equal(isRunning(pidIn(dir)), false);
});

test('a program that ignores the polite stop is killed after the grace period', async () => {
  const dir = sandbox();
  const stubborn = `process.on('SIGTERM', () => {}); require('node:fs').writeFileSync('grandchild.pid', String(process.pid)); setTimeout(() => {}, 60000);`;

  assert.equal(await runLogged(dir, [process.execPath, '-e', stubborn], join(dir, 'run.log'), 1500), null);
  assert.equal(isRunning(pidIn(dir)), false);
});
