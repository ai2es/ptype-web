import { describe, expect, it } from 'vitest';
import fixtures from '../testdata/fixtures.json';
import { soundingLayers, soundingStats } from './stats';

const close = (actual: number, expected: number | null, tol: number) => {
  if (expected === null) expect(actual).toBeNaN();
  else expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
};

describe('soundingStats', () => {
  it('matches calc_sounding_stats from the Flask backend', () => {
    for (const { t, expected: e } of fixtures.stats) {
      const s = soundingStats(t, fixtures.heights);
      close(s.coldArea, e.cold_area, 1);
      close(s.warmArea, e.warm_area, 1);
      close(s.coldThickness, e.cold_thickness, 1);
      close(s.warmThickness, e.warm_thickness, 1);
      close(s.minCold, e.min_cold, 1e-3);
      close(s.maxWarm, e.max_warm, 1e-3);
      close(s.highestCrossing, e.highest_crossing, 1e-2);
      close(s.lowestCrossing, e.lowest_crossing, 1e-2);
      close(s.surfaceTemp, e.surface_temp, 1e-3);
    }
  });
});

describe('soundingLayers', () => {
  it('adds up to the totals of soundingStats', () => {
    for (const { t } of fixtures.stats) {
      const s = soundingStats(t, fixtures.heights);
      const layers = soundingLayers(t, fixtures.heights);
      const sum = (warm: boolean, key: 'energy' | 'depth') =>
        Math.trunc(layers.filter((l) => l.warm === warm).reduce((a, l) => a + l[key], 0));
      expect(sum(true, 'energy')).toBe(s.warmArea);
      expect(sum(false, 'energy')).toBe(s.coldArea);
      expect(sum(true, 'depth')).toBe(s.warmThickness);
      expect(sum(false, 'depth')).toBe(s.coldThickness);
      if (layers.length) {
        expect(layers[0].base).toBe(0);
        expect(layers[0].top).toBeCloseTo(s.lowestCrossing, 6);
        expect(layers[layers.length - 1].top).toBeCloseTo(s.highestCrossing, 6);
      }
      for (let k = 1; k < layers.length; k++) expect(layers[k].base).toBe(layers[k - 1].top);
    }
  });

  it('splits a warm nose over a cold surface layer and a second warm layer aloft', () => {
    const heights = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000];
    const t = [-2, -3, -1, 1, 3, 1, -1, 2, -4];
    const layers = soundingLayers(t, heights);
    expect(layers.map((l) => l.warm)).toEqual([false, true, false, true]);
    expect(layers[0]).toMatchObject({ base: 0, top: 625, depth: 625, extreme: -3, extremeHeight: 250 });
    expect(layers[1]).toMatchObject({ base: 625, top: 1375, depth: 750, extreme: 3, extremeHeight: 1000 });
    // Two triangles of 1 degC x 125 m and two trapezoids from 1 to 3 degC over 250 m, times g / 273.15.
    expect(layers[1].energy).toBeCloseTo((9.81 / 273.15) * (2 * 62.5 + 2 * 500), 6);
    expect(layers[3]).toMatchObject({ warm: true, extreme: 2, extremeHeight: 1750 });
    expect(layers[3].top).toBeCloseTo(1750 + 250 / 3, 6);
  });

  it('has no layers when the profile never reaches 0 degC, and none of no depth when a level is exactly 0', () => {
    expect(soundingLayers([-1, -2, -3], [0, 250, 500])).toEqual([]);
    const layers = soundingLayers([-1, 0, -2], [0, 250, 500]);
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ warm: false, base: 0, top: 250 });
  });
});
