import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { canonDocValues } from '../src/canon-doc.ts';

test('with no machine tool the section says so instead of an empty table', () => {
  const values = canonDocValues([], {});

  assert.match(values.canonMachineTools ?? '', /expects no tools on the machine/);
  assert.match(values.canonModules ?? '', /^\| Module \| Why it is here \|/);
});
