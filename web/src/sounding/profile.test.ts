import { describe, expect, it } from 'vitest';
import { editThermo, type Profile } from './profile';

const profile = (t: number[], td: number[]): Profile => ({
  t, td,
  p: t.map((_, k) => 1000 - 50 * k),
  heights: t.map((_, k) => 500 * k),
  u: t.map(() => 0),
  v: t.map(() => 0),
});

const free = { sigma: 0, lockRh: false };
const spread = { sigma: 1, lockRh: false };

describe('editThermo', () => {
  const start = profile([10, 5, 0, -5], [4, 2, -3, -10]);

  it('stops the dewpoint at the temperature', () => {
    const out = editThermo(start, 'td', 1, 10, free);
    expect(out.td[1]).toBe(5);
    expect(out.t).toEqual(start.t);
  });

  it('stops the temperature at the dewpoint and leaves the dewpoint alone', () => {
    const out = editThermo(start, 't', 2, -10, free);
    expect(out.t[2]).toBe(-3);
    expect(out.td).toEqual(start.td);
  });

  it('stops each level of a spread drag at its own dewpoint', () => {
    const out = editThermo(start, 't', 1, -20, spread);
    out.t.forEach((t, k) => expect(t).toBeGreaterThanOrEqual(start.td[k]));
    expect(out.t[1]).toBe(start.td[1]);
    expect(out.td).toEqual(start.td);
  });

  it('lets a saturated level be dragged apart again', () => {
    const sat = profile([10, 5], [10, 5]);
    expect(editThermo(sat, 't', 0, 2, free).t[0]).toBe(12);
    expect(editThermo(sat, 'td', 0, -2, free).td[0]).toBe(8);
    expect(editThermo(sat, 't', 0, -2, free).t[0]).toBe(10);
  });

  it('moves both traces together with the humidity locked', () => {
    const out = editThermo(start, 't', 1, -10, { sigma: 0, lockRh: true });
    expect(out.t[1]).toBeCloseTo(-5);
    expect(out.td[1]).toBeLessThan(out.t[1]);
  });
});
