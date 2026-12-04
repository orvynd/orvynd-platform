import { expect, test } from 'vitest';

test('deliberate remote CI failure', () => {
  expect('actual').toBe('expected');
});
