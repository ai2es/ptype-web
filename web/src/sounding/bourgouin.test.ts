import { describe, expect, it } from 'vitest';
import { BOURGOUIN_TYPES, revisedBourgouin } from './bourgouin';
import fixtures from './bourgouin.fixtures.json';
import { wetBulbProfile } from './wetBulb';

// Made by `revised_bourgouin` in ptype-physical (ptype/hrrr_fast/bourgouin.py), the code behind the map's
// Bourgouin layer, on hand-built and random profiles over the network's 0-5 km by 250 m levels.
const classOf = (cls: number) => (cls === 254 ? null : BOURGOUIN_TYPES[cls]);

describe('revisedBourgouin', () => {
  it('covers every type', () => {
    expect(new Set(fixtures.map((f) => f.cls))).toEqual(new Set([0, 1, 2, 3]));
  });

  for (const f of fixtures) {
    it(`matches ptype-physical: ${f.name}`, () => {
      const r = revisedBourgouin(f, f.tw);
      r.probs.forEach((v, k) => expect(v).toBeCloseTo(f.probs[k], 3));
      expect(r.best).toBe(classOf(f.cls));
      expect(r.probIce).toBeCloseTo(f.probIce, 2);
      expect(r.meAll).toBeCloseTo(f.meAll, 2);
      expect(r.reFz).toBeCloseTo(f.reFz, 2);
      expect(r.mePl).toBeCloseTo(f.mePl, 2);
      expect(r.rePl).toBeCloseTo(f.rePl, 2);
    });
  }

  it("gives the same type with the skew-T's own wet-bulb temperature", () => {
    const same = fixtures.filter((f) => revisedBourgouin(f, wetBulbProfile(f)).best === classOf(f.cls));
    expect(same.length).toBe(fixtures.length);
  });
});
