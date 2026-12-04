import { describe, expect, it } from 'vitest';

import { readPort } from './port.js';

describe('readPort', () => {
  it('uses the explicit fallback only when no value exists', () => {
    expect(readPort(undefined, 3020)).toBe(3020);
  });

  it('accepts valid explicit ports', () => {
    expect(readPort('1', 3020)).toBe(1);
    expect(readPort('65535', 3020)).toBe(65_535);
  });

  it('rejects invalid, fractional and out-of-range ports', () => {
    expect(() => readPort('', 3020)).toThrow('Invalid TCP port');
    expect(() => readPort('abc', 3020)).toThrow('Invalid TCP port');
    expect(() => readPort('12.5', 3020)).toThrow('Invalid TCP port');
    expect(() => readPort('0', 3020)).toThrow('Invalid TCP port');
    expect(() => readPort('65536', 3020)).toThrow('Invalid TCP port');
  });
});
