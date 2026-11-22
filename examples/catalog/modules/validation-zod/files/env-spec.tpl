import { expect, test } from 'vitest';
import { parseEnv } from './env.js';

test('a missing PORT falls back to 3001', () => {
  expect(parseEnv({}).PORT).toBe(3001);
});

test('an invalid value fails naming the variable', () => {
  expect(() => parseEnv({ PORT: 'abc' })).toThrow(/PORT/);
});
