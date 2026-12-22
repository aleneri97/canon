import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { postCommands, removals } from '../src/steps.ts';
import { loadVersions } from '../src/versions.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

type Build = { capabilities?: string[]; existing?: Record<string, string> };

const build = ({ capabilities = [], existing = {} }: Build = {}): ReturnType<typeof buildPlan> => {
  const modules = resolveSelection(['core-quality'], loadModules(EXAMPLE_ROOT));
  return buildPlan(modules, baseAnswers(EXAMPLE_ROOT, 'demo'), new Set(capabilities), (path) => existing[path]);
};

const generated = (path: string, options: Build = {}): string => {
  const found = build(options).find((entry) => entry.path === path);
  assert.ok(found, `core-quality does not generate ${path}`);
  return found.content;
};

const packageJson = (): {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
  knip: { ignore: string[]; ignoreBinaries: string[] };
} => JSON.parse(generated('package.json'));

test('verify includes knip, and dependencies come from versions.json', () => {
  const { scripts, devDependencies } = packageJson();
  const { packages } = loadVersions(EXAMPLE_ROOT);

  assert.match(scripts.verify ?? '', /run knip/);
  assert.equal(scripts.secrets, 'gitleaks git --redact --no-banner');
  assert.equal(devDependencies.knip, packages.knip?.resolved);
  assert.equal(devDependencies['@commitlint/cli'], packages['@commitlint/cli']?.resolved);
  assert.equal(
    devDependencies['@commitlint/config-conventional'],
    packages['@commitlint/config-conventional']?.resolved,
  );
});

test('knip and Biome ignore the canon cache, and knip knows gitleaks is an external binary', () => {
  assert.deepEqual(packageJson().knip, { ignore: ['.canon/**'], ignoreBinaries: ['gitleaks'] });

  const biome = generated('biome.json');
  assert.match(biome, /"!\*\*\/\.canon"/);
  assert.match(biome, /"!\*\*\/\.canon\.json"/);
});

test('a missing gitleaks warns instead of failing the commit', () => {
  assert.match(
    generated('lefthook.yml'),
    /if command -v gitleaks [^\n]+; then\n\s+gitleaks git --staged [^\n]+;\n\s+else\n\s+echo "gitleaks is not installed/,
  );
});

test('pnpm 11 does not block the install because of the lefthook script', () => {
  assert.match(generated('pnpm-workspace.yaml'), /allowBuilds:\n\s+lefthook: false/);
});

// What `ng new --skip-install` writes, reduced to what matters here.
const ANGULAR = {
  'package.json': JSON.stringify({
    name: 'demo',
    version: '0.0.0',
    scripts: { test: 'ng test', build: 'ng build' },
    devDependencies: { typescript: '~6.0.2', prettier: '^3.8.1', vitest: '^4.0.8' },
  }),
  'tsconfig.json':
    '/* generated */\n{ "compilerOptions": { "target": "ES2022", "module": "preserve" }, "files": [] }\n',
};

test('a project without a framework gets a Node setup that typechecks from the first minute', () => {
  const tsconfig = JSON.parse(generated('tsconfig.json'));

  assert.equal(tsconfig.compilerOptions.module, 'NodeNext');
  assert.deepEqual(tsconfig.include, ['src/**/*.ts']);
  assert.match(generated('src/index.ts'), /export/);

  const pkg = JSON.parse(generated('package.json'));
  assert.equal(pkg.scripts.typecheck, 'tsc --noEmit');
  assert.equal(pkg.scripts.test, undefined, 'the test runner comes from testing-vitest, not from core');
  assert.equal(pkg.type, 'module');
});

test('package.json is written the way Biome formats it, so check and update find nothing to change', () => {
  for (const options of [{}, { capabilities: ['scaffold'], existing: ANGULAR }]) {
    const text = generated('package.json', options);

    assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 2)}\n`, 'objects and arrays are always expanded');
  }
});

test('with a scaffold canon adds its strictness but not the Node-only setup', () => {
  const options = { capabilities: ['scaffold'], existing: ANGULAR };
  const tsconfig = JSON.parse(generated('tsconfig.json', options));

  assert.equal(tsconfig.compilerOptions.module, 'preserve', 'the scaffolder decides how modules are resolved');
  assert.equal(tsconfig.compilerOptions.moduleResolution, undefined);
  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.verbatimModuleSyntax, true);
  assert.deepEqual(tsconfig.files, [], 'what only the scaffolder wrote survives');
  assert.equal(tsconfig.include, undefined);
  assert.equal(
    build(options).some((entry) => entry.path === 'src/index.ts'),
    false,
    'the scaffolder brings its own code',
  );
});

test('with a scaffold the versions it pinned win, and Prettier is gone', () => {
  const pkg = JSON.parse(generated('package.json', { capabilities: ['scaffold'], existing: ANGULAR }));
  const { packages } = loadVersions(EXAMPLE_ROOT);

  assert.equal(pkg.devDependencies.typescript, '~6.0.2');
  assert.equal(pkg.devDependencies.vitest, '^4.0.8');
  assert.equal(pkg.devDependencies.prettier, undefined);
  assert.equal(pkg.devDependencies['@biomejs/biome'], packages['@biomejs/biome']?.resolved);
  assert.equal(pkg.scripts.test, 'ng test', 'the framework owns test and typecheck');
  assert.equal(pkg.scripts.build, 'ng build');
  assert.equal(pkg.scripts.typecheck, undefined);
  assert.equal(pkg.type, undefined);
  assert.equal(pkg.name, 'demo');
});

test('canon writes the pnpm version it declares even over the one the scaffolder wrote', () => {
  const existing = { 'package.json': JSON.stringify({ packageManager: 'pnpm@0.0.1' }) };
  const pkg = JSON.parse(generated('package.json', { capabilities: ['scaffold'], existing }));

  assert.equal(pkg.packageManager, `pnpm@${loadVersions(EXAMPLE_ROOT).packageManager.resolved}`);
});

test('create makes the project a git repository first, because the hook install fails without one', () => {
  const modules = resolveSelection(['core-quality'], loadModules(EXAMPLE_ROOT));
  const answers = baseAnswers(EXAMPLE_ROOT, 'demo');

  assert.deepEqual(postCommands(modules, answers, new Set()), [
    ['git', 'init', '--initial-branch=main'],
    ['pnpm', 'install'],
    ['pnpm', 'exec', 'biome', 'check', '--write', '.'],
  ]);
  assert.deepEqual(removals(modules, answers, new Set()), ['.prettierrc']);
});
