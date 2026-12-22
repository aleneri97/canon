// Packs the package, installs the tarball outside the repo and uses it as a stranger would. The other tests run the
// sources, so only this one sees what npm really delivers. It needs no network and creates no project.
//
//   node packages/cli/scripts/smoke-package.ts
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_ENV, COMMAND, ERROR_CODE, FLAG } from '../src/constants.ts';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_FILE = 'package.json';
const TARBALL_SUFFIX = '.tgz';
const SHIPPED = ['LICENSE', 'README.md', 'catalog', 'dist', PACKAGE_FILE, 'src'];
const CATALOG = 'my-catalog';
const RECIPE = 'webapp';

const { name, version } = JSON.parse(readFileSync(join(PACKAGE_ROOT, PACKAGE_FILE), 'utf8')) as {
  name: string;
  version: string;
};

const temp = mkdtempSync(join(tmpdir(), 'canon-package-'));
const app = join(temp, 'app');
// A clone's catalog must not reach the installed engine through the environment.
const env = { ...process.env, [CATALOG_ENV]: '', NO_COLOR: '1' };

function run(cwd: string, command: string, args: string[]): { status: number | null; output: string } {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ?? ''}` };
}

function succeed(cwd: string, command: string, args: string[]): string {
  const { status, output } = run(cwd, command, args);
  assert.equal(status, 0, `${command} ${args.join(' ')}\n${output}`);
  return output;
}

succeed(PACKAGE_ROOT, 'npm', ['pack', '--pack-destination', temp]);
const tarball = readdirSync(temp).find((file) => file.endsWith(TARBALL_SUFFIX));
assert.ok(tarball, 'npm pack wrote no tarball');

mkdirSync(app);
writeFileSync(join(app, PACKAGE_FILE), '{ "private": true }\n');
succeed(app, 'npm', ['install', '--offline', '--no-audit', '--no-fund', join(temp, tarball)]);
assert.deepEqual(readdirSync(join(app, 'node_modules', name)).sort(), [...SHIPPED].sort(), 'what the package ships');

const canon = join(app, 'node_modules', '.bin', 'canon');
assert.ok(succeed(app, canon, [COMMAND.help]).includes(version), 'help shows the version of the package');
// `npx <package>` finds the command although it is not called like the package.
succeed(temp, 'npm', [
  'exec',
  '--yes',
  '--offline',
  `--cache=${join(temp, 'cache')}`,
  `./${tarball}`,
  '--',
  COMMAND.help,
]);

// The folder of the project that installed canon is not a catalog, whatever it holds.
mkdirSync(join(app, 'modules'));
const uncatalogued = run(app, canon, [COMMAND.create, 'demo', FLAG.recipe, RECIPE]);
assert.equal(uncatalogued.status, 1, uncatalogued.output);
assert.match(uncatalogued.output, new RegExp(`${ERROR_CODE.CATALOG_MISSING}.*canon ${COMMAND.init}`));

succeed(temp, canon, [COMMAND.init, CATALOG]);
succeed(temp, canon, [COMMAND.create, 'demo', FLAG.catalog, CATALOG, FLAG.recipe, RECIPE, FLAG.dryRun]);

rmSync(temp, { recursive: true, force: true });
console.log(`${name} ${version} installs and runs from its tarball`);
