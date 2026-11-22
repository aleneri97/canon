import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyChanges, describeChanges, formatJson, materialize } from '../src/catalog-changes.ts';
import { loadModules } from '../src/modules.ts';
import { fixtureRoot } from './fixtures.ts';

const CATEGORY = { id: 'charts', title: 'Charts', area: 'web', order: 10, preselected: false };

const read = (root: string, path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'));

test('formatJson keeps on one line what fits in 120 columns even as the last element', () => {
  // Indent plus array total exactly 120 columns; reserving a comma that is not there used to open it.
  const blocks = [
    '00-project.md',
    '10-sessions.md',
    '20-hygiene.md',
    '30-before-finishing.md',
    'error-handling-tips.md',
  ];
  const text = formatJson({ files: [{ path: 'AGENTS.md', mode: 'managed', blocks }] });

  assert.ok(text.includes(`      "blocks": ${JSON.stringify(blocks).replaceAll(',', ', ')}\n`), text);
});

test('new-module writes a module.json that loads', () => {
  const root = fixtureRoot({}, [CATEGORY]);

  applyChanges(root, [
    {
      kind: 'new-module',
      id: 'charts-chartjs',
      module: {
        id: 'charts-chartjs',
        kind: 'addon',
        status: 'trial',
        history: [],
        category: 'charts',
        label: 'Chart.js',
        reason: 'Canvas charts for many points',
        provides: [],
        requires: [],
        conflicts: [],
        reviewedAt: '2026-09-19',
        reviewEvery: '6 months',
        watch: [],
      },
    },
  ]);

  assert.equal(loadModules(root).get('charts-chartjs')?.label, 'Chart.js');
});

test('new-module on an existing id fails instead of overwriting it', () => {
  const root = fixtureRoot({ 'charts-chartjs': { category: 'charts' } }, [CATEGORY]);

  assert.throws(
    () => materialize(root, [{ kind: 'new-module', id: 'charts-chartjs', module: {} }]),
    (error: unknown) => (error as { code?: string }).code === 'MODULE_DUPLICATE',
  );
});

test('patch-module changes and removes fields without touching the rest', () => {
  const root = fixtureRoot({ 'charts-recharts': { category: 'charts', recommended: true, label: 'Recharts' } }, [
    CATEGORY,
  ]);

  applyChanges(root, [
    {
      kind: 'patch-module',
      id: 'charts-recharts',
      set: {
        status: 'rejected',
        history: [{ to: 'rejected', at: '2027-03-10', by: 'Ada Lovelace', reason: 'unmaintained' }],
      },
      unset: ['recommended'],
    },
  ]);

  const module = read(root, 'modules/charts-recharts/module.json') as Record<string, unknown>;
  assert.equal(module.status, 'rejected');
  assert.deepEqual(module.history, [{ to: 'rejected', at: '2027-03-10', by: 'Ada Lovelace', reason: 'unmaintained' }]);
  assert.equal('recommended' in module, false);
  assert.equal(module.label, 'Recharts');
});

test('two changes to the same file accumulate instead of overwriting each other', () => {
  const root = fixtureRoot({}, [CATEGORY], { zod: { channel: 'latest-stable', resolved: '4.0.0' } });
  const entry = { channel: 'latest-stable', source: 'npm', resolved: '0.0.0', resolvedAt: '2026-09-19' };

  applyChanges(root, [
    { kind: 'add-packages', entries: { 'chart.js': entry } },
    { kind: 'add-packages', entries: { 'ng-zorro-antd': entry, zod: entry } },
  ]);

  const packages = (read(root, 'versions.json') as { packages: Record<string, { resolved: string }> }).packages;
  assert.deepEqual(Object.keys(packages).sort(), ['chart.js', 'ng-zorro-antd', 'zod']);
  assert.equal(packages.zod?.resolved, '4.0.0', 'a package that already had a version keeps it');
});

test('add-packages writes a pinned tool under tools and leaves packages alone', () => {
  const root = fixtureRoot({}, [CATEGORY], { zod: { channel: 'latest-stable', resolved: '4.0.0' } });
  const redis = {
    channel: 'pinned',
    source: 'endoflife.date/redis',
    resolved: '8.0',
    resolvedAt: '2026-11-04',
    templateValue: 'redisVersion',
  };

  applyChanges(root, [{ kind: 'add-packages', section: 'tools', entries: { redis } }]);

  const versions = read(root, 'versions.json') as { packages: Record<string, unknown>; tools: Record<string, unknown> };
  assert.deepEqual(versions.tools, { redis });
  assert.deepEqual(Object.keys(versions.packages), ['zod']);
});

const agentModule = (): Record<string, unknown> => ({
  files: [
    { path: 'AGENTS.md', mode: 'managed', blocks: ['project.md', { name: 'i18n.md', requires: ['ui'] }] },
    { path: 'CLAUDE.md', mode: 'managed', sameAs: 'AGENTS.md' },
    { path: '.mcp.json', mode: 'managed', assemble: 'json', blocks: ['context7.json'] },
    { path: '.gitignore', mode: 'merged', assemble: 'lines', blocks: ['gitignore.txt'] },
  ],
});

const filesOf = (root: string): { path: string; blocks?: unknown[]; requires?: string[] }[] =>
  (read(root, 'modules/agent-workflow/module.json') as { files: { path: string; blocks?: unknown[] }[] }).files;

const blocksOf = (root: string, path: string): unknown => filesOf(root).find((file) => file.path === path)?.blocks;

test('patch-blocks changes only the named file: a rule cannot end up in .mcp.json', () => {
  const root = fixtureRoot({ 'agent-workflow': agentModule() }, []);

  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: 'errors.md' }]);

  assert.deepEqual(blocksOf(root, 'AGENTS.md'), ['project.md', { name: 'i18n.md', requires: ['ui'] }, 'errors.md']);
  assert.deepEqual(blocksOf(root, '.mcp.json'), ['context7.json']);
  assert.deepEqual(blocksOf(root, '.gitignore'), ['gitignore.txt']);

  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', remove: 'project.md' }]);
  assert.deepEqual(blocksOf(root, 'AGENTS.md'), [{ name: 'i18n.md', requires: ['ui'] }, 'errors.md']);
  assert.deepEqual(blocksOf(root, '.mcp.json'), ['context7.json']);
});

test('patch-blocks adds a conditional block, and one that already exists by name is not duplicated', () => {
  const root = fixtureRoot({ 'agent-workflow': agentModule() }, []);
  const rule = { name: 'components.md', requires: ['ui'] };

  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: rule }]);
  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: rule }]);
  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: 'i18n.md' }]);

  assert.deepEqual(blocksOf(root, 'AGENTS.md'), ['project.md', { name: 'i18n.md', requires: ['ui'] }, rule]);
});

test('patch-blocks on a file not assembled from blocks names it instead of inventing it', () => {
  const root = fixtureRoot({ 'agent-workflow': agentModule() }, []);

  assert.throws(
    () => materialize(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'CLAUDE.md', add: 'x.md' }]),
    /CLAUDE\.md is not assembled from blocks/,
  );
});

test('add-file declares a new file in the module, and remove-file drops it without deleting its template', () => {
  const root = fixtureRoot({ 'agent-workflow': agentModule() }, []);
  const skill = {
    path: '.claude/skills/tdd/SKILL.md',
    template: 'skills/tdd.tpl',
    mode: 'managed',
    requires: ['ui'],
    source: { repo: 'https://example.com/skills', path: 'skills/tdd', ref: '<commit>', license: 'MIT' },
  };

  applyChanges(root, [
    { kind: 'add-file', moduleId: 'agent-workflow', file: skill },
    { kind: 'new-file', path: 'modules/agent-workflow/files/skills/tdd.tpl', content: '---\nname: tdd\n---\n' },
  ]);
  assert.deepEqual(filesOf(root).at(-1), skill);

  assert.throws(
    () => materialize(root, [{ kind: 'add-file', moduleId: 'agent-workflow', file: skill }]),
    (error: unknown) => (error as { code?: string }).code === 'FILE_DUPLICATE',
  );

  applyChanges(root, [{ kind: 'remove-file', moduleId: 'agent-workflow', path: skill.path }]);
  assert.equal(
    filesOf(root).some((file) => file.path === skill.path),
    false,
  );
  assert.ok(
    existsSync(join(root, 'modules/agent-workflow/files/skills/tdd.tpl')),
    'removing does not delete the template',
  );

  assert.throws(
    () => materialize(root, [{ kind: 'remove-file', moduleId: 'agent-workflow', path: skill.path }]),
    (error: unknown) => (error as { code?: string }).code === 'FILE_UNKNOWN',
  );
});

const twoTopologies = (): Record<string, unknown> => ({
  files: [
    { path: 'AGENTS.md', mode: 'managed', unless: ['topology:monorepo'], blocks: ['project.md'] },
    { path: 'AGENTS.md', mode: 'managed', requires: ['topology:monorepo'], blocks: ['project.md', 'monorepo.md'] },
  ],
});

test('patch-blocks reaches every entry of the path: a rule lands in both the single-app and the monorepo AGENTS.md', () => {
  const root = fixtureRoot({ 'agent-workflow': twoTopologies() }, []);
  const rule = { name: 'payments.md', requires: ['payments'] };

  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: rule }]);
  assert.deepEqual(
    filesOf(root).map((file) => file.blocks),
    [
      ['project.md', rule],
      ['project.md', 'monorepo.md', rule],
    ],
  );

  applyChanges(root, [{ kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', remove: 'payments.md' }]);
  assert.deepEqual(
    filesOf(root).map((file) => file.blocks),
    [['project.md'], ['project.md', 'monorepo.md']],
  );
});

test('add-file accepts a twin with other conditions and refuses only the exact duplicate', () => {
  const root = fixtureRoot({ 'agent-workflow': agentModule() }, []);
  const angular = {
    path: 'src/setup.ts',
    template: 'setup-angular.tpl',
    mode: 'seeded',
    requires: ['framework:angular'],
  };
  const react = { path: 'src/setup.ts', template: 'setup-react.tpl', mode: 'seeded', requires: ['spa'] };

  applyChanges(root, [
    { kind: 'add-file', moduleId: 'agent-workflow', file: angular },
    { kind: 'add-file', moduleId: 'agent-workflow', file: react },
    { kind: 'new-file', path: 'modules/agent-workflow/files/setup-angular.tpl', content: 'a\n' },
    { kind: 'new-file', path: 'modules/agent-workflow/files/setup-react.tpl', content: 'r\n' },
  ]);
  assert.equal(filesOf(root).filter((file) => file.path === 'src/setup.ts').length, 2);

  assert.throws(
    () =>
      materialize(root, [
        { kind: 'add-file', moduleId: 'agent-workflow', file: { ...angular, template: 'other.tpl' } },
      ]),
    (error: unknown) => (error as { code?: string }).code === 'FILE_DUPLICATE',
  );
});

test('remove-file on a path with twins refuses without conditions and removes only the named twin with them', () => {
  const root = fixtureRoot({ 'agent-workflow': twoTopologies() }, []);

  assert.throws(
    () => materialize(root, [{ kind: 'remove-file', moduleId: 'agent-workflow', path: 'AGENTS.md' }]),
    (error: unknown) => (error as { code?: string }).code === 'FILE_AMBIGUOUS',
  );

  applyChanges(root, [
    {
      kind: 'remove-file',
      moduleId: 'agent-workflow',
      path: 'AGENTS.md',
      conditions: { requires: ['topology:monorepo'] },
    },
  ]);
  assert.deepEqual(
    filesOf(root).map((file) => file.blocks),
    [['project.md']],
  );
});

test('patch-module writes a field it adds next to its usual neighbour, not last', () => {
  const root = fixtureRoot({ 'email-core': { requires: ['email'] } }, []);

  applyChanges(root, [{ kind: 'patch-module', id: 'email-core', set: { auto: true, requiresAny: ['api'] } }]);

  const keys = Object.keys(read(root, 'modules/email-core/module.json') as Record<string, unknown>);
  assert.equal(keys[keys.indexOf('status') + 1], 'auto');
  assert.equal(keys[keys.indexOf('requires') + 1], 'requiresAny');
});

test('patch-entry names one entry by path and conditions, and refuses an unknown or ambiguous one', () => {
  const root = fixtureRoot({ 'agent-workflow': twoTopologies() }, []);
  const monorepo = { path: 'AGENTS.md', conditions: { requires: ['topology:monorepo'] } };

  applyChanges(root, [
    {
      kind: 'patch-entry',
      moduleId: 'agent-workflow',
      list: 'files',
      match: monorepo,
      set: { requiresAny: ['topology:monorepo', 'topology:workspace'] },
      unset: ['requires'],
    },
  ]);
  assert.deepEqual(filesOf(root)[1], {
    path: 'AGENTS.md',
    mode: 'managed',
    requiresAny: ['topology:monorepo', 'topology:workspace'],
    blocks: ['project.md', 'monorepo.md'],
  });

  assert.throws(
    () =>
      materialize(root, [{ kind: 'patch-entry', moduleId: 'agent-workflow', list: 'files', match: monorepo, set: {} }]),
    (error: unknown) => (error as { code?: string }).code === 'ENTRY_UNKNOWN',
  );

  const twice = fixtureRoot(
    {
      'agent-workflow': {
        files: [
          { path: 'a.md', mode: 'seeded', template: 'a.tpl' },
          { path: 'a.md', mode: 'seeded', template: 'b.tpl' },
        ],
      },
    },
    [],
  );
  assert.throws(
    () =>
      materialize(twice, [
        {
          kind: 'patch-entry',
          moduleId: 'agent-workflow',
          list: 'files',
          match: { path: 'a.md', conditions: {} },
          set: {},
        },
      ]),
    (error: unknown) => (error as { code?: string }).code === 'ENTRY_AMBIGUOUS',
  );
});

test('new-file does not overwrite an existing file', () => {
  const root = fixtureRoot({ 'charts-chartjs': { category: 'charts' } }, [CATEGORY]);

  assert.throws(
    () => materialize(root, [{ kind: 'new-file', path: 'modules/charts-chartjs/module.json', content: 'x' }]),
    (error: unknown) => (error as { code?: string }).code === 'FILE_EXISTS',
  );
});

test('if what was written does not load, everything is restored and not even the new folder remains', () => {
  const root = fixtureRoot({ 'charts-recharts': { category: 'charts' } }, [CATEGORY]);
  const before = readFileSync(join(root, 'modules/charts-recharts/module.json'), 'utf8');

  // Without "reason" or "history" the validator rejects it, and so would every canon command.
  assert.throws(
    () =>
      applyChanges(root, [
        {
          kind: 'new-module',
          id: 'charts-roto',
          module: { id: 'charts-roto', kind: 'addon', status: 'trial' },
        },
        { kind: 'patch-module', id: 'charts-recharts', set: { label: 'Changed' } },
      ]),
    /Nothing was written/,
  );

  assert.equal(readFileSync(join(root, 'modules/charts-recharts/module.json'), 'utf8'), before);
  assert.equal(existsSync(join(root, 'modules/charts-roto')), false);
  assert.ok(loadModules(root).has('charts-recharts'), 'the catalog still loads');
});

test('describeChanges shows screen lines that are not writable content', () => {
  const [view] = describeChanges([
    { kind: 'patch-module', id: 'charts-recharts', set: { recommended: true }, unset: ['x'] },
  ]);

  assert.equal(view?.path, 'modules/charts-recharts/module.json');
  assert.deepEqual(view?.lines, ['+ "recommended": true', '- "x"']);
});

test('describeChanges shows a conditional block and a new file', () => {
  const rule = { name: 'components.md', requires: ['ui'] };
  const [block, file, gone] = describeChanges([
    { kind: 'patch-blocks', moduleId: 'agent-workflow', file: 'AGENTS.md', add: rule, remove: 'old.md' },
    { kind: 'add-file', moduleId: 'agent-workflow', file: { path: 'a/b.md', template: 'b.tpl', mode: 'managed' } },
    { kind: 'remove-file', moduleId: 'agent-workflow', path: 'a/b.md' },
  ]);

  assert.equal(block?.path, 'modules/agent-workflow/module.json');
  assert.deepEqual(block?.lines, ['+ { "name": "components.md", "requires": ["ui"] }', '- "old.md"']);
  assert.match(file?.lines.join('\n') ?? '', /"path": "a\/b.md"/);
  assert.deepEqual(gone?.lines, ['- "a/b.md"']);
});
