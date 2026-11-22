import { expect, test } from 'vitest';
import { parseEnv } from './env.ts';

test('a missing NODE_ENV falls back to development', () => {
  expect(parseEnv({}).NODE_ENV).toBe('development');
});

test('an invalid value fails naming the variable', () => {
  expect(() => parseEnv({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
});
