import { strict as assert } from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { byOrder, capabilitiesFor, withAutoModules } from '../src/catalog.ts';
import { baseAnswers, buildPlan } from '../src/commands.ts';
import { ANSWER } from '../src/constants.ts';
import { gitUserName } from '../src/core.ts';
import { loadModules, resolveSelection } from '../src/modules.ts';
import { EXAMPLE_ROOT } from './fixtures.ts';

const catalog = loadModules(EXAMPLE_ROOT);
const HOLDER = 'Ada Lovelace';

const LICENSES = [
  { id: 'license-private', spdx: 'UNLICENSED', title: /^Copyright \(c\) \d{4} Ada Lovelace\. All rights reserved\./ },
  { id: 'license-agpl-3-0', spdx: 'AGPL-3.0-only', title: /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/ },
  { id: 'license-gpl-3-0', spdx: 'GPL-3.0-only', title: /GNU GENERAL PUBLIC LICENSE\s+Version 3/ },
  { id: 'license-mpl-2-0', spdx: 'MPL-2.0', title: /Mozilla Public License Version 2\.0/ },
  { id: 'license-apache-2-0', spdx: 'Apache-2.0', title: /Apache License\s+Version 2\.0/ },
  { id: 'license-mit', spdx: 'MIT', title: /^MIT License\n\nCopyright \(c\) \d{4} Ada Lovelace\n/ },
];

function projectWith(license: string): Map<string, string> {
  const ids = ['core-quality', license];
  const modules = resolveSelection(withAutoModules(ids, catalog), catalog, capabilitiesFor([], undefined));
  const answers = baseAnswers(EXAMPLE_ROOT, 'demo', { [ANSWER.licenseHolder]: HOLDER });
  const plan = buildPlan(modules, answers, capabilitiesFor(modules, undefined), () => undefined);
  return new Map(plan.map((entry) => [entry.path, entry.content]));
}

for (const { id, spdx, title } of LICENSES.filter(({ id }) => catalog.has(id))) {
  test(`${id} writes its LICENSE and the ${spdx} identifier in package.json`, () => {
    const files = projectWith(id);
    const packageJson: { license?: string } = JSON.parse(files.get('package.json') ?? '{}');

    assert.match(files.get('LICENSE') ?? '', title);
    assert.equal(packageJson.license, spdx);
  });
}

test('an option without `order` follows the ordered ones, and ties keep their reading order', () => {
  const base = catalog.get('license-mit');
  assert.ok(base);
  const at = (order?: number) => ({ ...base, order });
  const { order: _unset, ...unordered } = base;

  assert.ok(byOrder(at(10), at(20)) < 0);
  assert.ok(byOrder(at(20), unordered) < 0);
  assert.ok(byOrder(unordered, at(20)) > 0);
  assert.equal(byOrder(unordered, unordered), 0);
});

test('the copyright holder is the git user, and the project name when git has none', () => {
  const saved = { ...process.env };
  const cwd = process.cwd();
  process.chdir(mkdtempSync(join(tmpdir(), 'canon-git-')));

  try {
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
    assert.equal(gitUserName(), undefined);
    assert.equal(baseAnswers(EXAMPLE_ROOT, 'demo')[ANSWER.licenseHolder], 'demo');

    Object.assign(process.env, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: HOLDER,
    });
    assert.equal(baseAnswers(EXAMPLE_ROOT, 'demo')[ANSWER.licenseHolder], HOLDER);
  } finally {
    process.chdir(cwd);
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
