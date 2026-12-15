import { describe, expect, it } from 'vitest';
import { wetBulb, wetBulbProfile, wetBulbZeroHeight } from './wetBulb';

/**
 * Pressure (hPa), temperature, dewpoint and wet-bulb temperature (deg C), the last from
 * `metpy.calc.wet_bulb_temperature` of MetPy 1.7.1.
 */
const METPY: [number, number, number, number][] = [
  [1000, 20, 10, 13.998],
  [1000, 2, -8, -1.406],
  [1000, 1.5, -15, -3.149],
  [950, 0.5, -3, -0.87],
  [925, 3, -12, -1.915],
  [900, -5, -20, -8.453],
  [850, 5, -25, -2.862],
  [850, 1, 0, 0.547],
  [800, -10, -12, -10.568],
  [700, 0, -30, -7.077],
  [700, -8, -9, -8.353],
  [600, -15, -40, -18.301],
  [500, -25, -45, -26.78],
  [1013.25, 30, -10, 11.807],
  [1000, 35, 25, 27.271],
  [975, 1, -1, 0.183],
  [1000, -20, -35, -21.254],
];

describe('wetBulb', () => {
  it('matches MetPy to 0.02 °C', () => {
    for (const [p, t, td, expected] of METPY) {
      expect(Math.abs(wetBulb(t, td, p) - expected), `${t} °C, ${td} °C at ${p} hPa`).toBeLessThan(0.02);
    }
  });

  it('is the temperature in saturated air, and lies between dewpoint and temperature otherwise', () => {
    expect(wetBulb(10, 10, 850)).toBe(10);
    expect(wetBulb(-4, -4, 700)).toBe(-4);
    for (const p of [1000, 850, 700, 500]) {
      for (const t of [-20, -5, 0, 2, 15]) {
        for (const spread of [0.1, 1, 5, 20, 40]) {
          const tw = wetBulb(t, t - spread, p);
          expect(tw).toBeLessThan(t);
          expect(tw).toBeGreaterThan(t - spread);
        }
      }
    }
  });

  it('falls as the air dries', () => {
    const tw = [0, 1, 2, 5, 10, 20].map((spread) => wetBulb(2, 2 - spread, 950));
    for (let k = 1; k < tw.length; k++) expect(tw[k]).toBeLessThan(tw[k - 1]);
    // The case the trace is for: a shallow layer at +2 °C that dry air would cool below freezing.
    expect(wetBulb(2, -8, 950)).toBeLessThan(0);
  });

  it('gives no number for a missing value', () => {
    expect(wetBulb(NaN, -3, 900)).toBeNaN();
    expect(wetBulb(2, NaN, 900)).toBeNaN();
    expect(wetBulb(2, -3, NaN)).toBeNaN();
  });

  it('works level by level on a profile', () => {
    const profile = { t: [2, 0, -3], td: [-8, 0, -6], p: [1000, 925, 850] };
    expect(wetBulbProfile(profile)).toEqual([wetBulb(2, -8, 1000), 0, wetBulb(-3, -6, 850)]);
  });
});

describe('wetBulbZeroHeight', () => {
  const heights = [0, 250, 500, 750, 1000];

  it('finds the crossing between two levels', () => {
    expect(wetBulbZeroHeight([3, 1, -1, -3, -5], heights)).toBe(375);
    expect(wetBulbZeroHeight([0.5, -2, -4, -6, -8], heights)).toBe(50);
  });

  it('takes the highest crossing when there are several', () => {
    // Below freezing at the ground, a warm nose above it.
    expect(wetBulbZeroHeight([-2, 2, 1, -1, -3], heights)).toBe(625);
  });

  it('is at a level that is exactly 0 °C', () => {
    expect(wetBulbZeroHeight([2, 1, 0, -1, -2], heights)).toBe(500);
  });

  it('has no height when the wet-bulb stays on one side of 0 °C', () => {
    expect(wetBulbZeroHeight([-1, -2, -3, -4, -5], heights)).toBeNull();
    expect(wetBulbZeroHeight([9, 8, 7, 6, 5], heights)).toBeNull();
  });
});
