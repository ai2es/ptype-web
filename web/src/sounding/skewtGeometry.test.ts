import { describe, expect, it } from 'vitest';
import fixtures from '../testdata/fixtures.json';
import { editThermo, type Profile } from './profile';
import { adiabatsIn, DEFAULT_RANGE, geometry, isobarsIn, M, P_BASE, P_TOP, pressureRange } from './skewtGeometry';

/** Pressures at the fixture heights, 0 to 5 km above ground, over a surface at `surface` hPa. */
const pressures = (surface: number, scaleHeight = 7600) => fixtures.heights.map((z) => surface * Math.exp(-z / scaleHeight));

/** The desktop panel, a phone, and the desktop panel in a short window, as in the annotation tests. */
const SIZES: [number, number][] = [
  [336 + M.left + M.right, 350 + M.top + M.bottom],
  [253 + M.left + M.right, 364 + M.top + M.bottom],
  [401, 200],
];
/** Radius of a handle, px. */
const HANDLE = 4.5;

describe('pressureRange', () => {
  it('is 1050 to 450 hPa over low ground', () => {
    // From a deep low to a strong high at sea level, in cold and in warm air, and up to about 500 m.
    for (const surface of [950, 980, 1000, 1013, 1030]) {
      for (const scaleHeight of [7200, 7600, 8200]) expect(pressureRange(pressures(surface, scaleHeight))).toEqual(DEFAULT_RANGE);
    }
    expect(pressureRange([])).toEqual(DEFAULT_RANGE);
    expect(pressureRange([NaN, NaN])).toEqual(DEFAULT_RANGE);
  });

  it('holds every level of a profile over high ground', () => {
    const p = pressures(700);
    expect(Math.min(...p)).toBeLessThan(P_TOP);
    const range = pressureRange(p);
    // The surface is at the bottom, as it is in a profile from sea level, and the spare room is above.
    expect(range.base).toBe(725);
    expect(range.top).toBeCloseTo((725 * P_TOP) / P_BASE, 9);
    for (const [W, H] of SIZES) {
      const { h, yOf } = geometry(W, H, range);
      for (const v of p) {
        expect(yOf(v)).toBeGreaterThan(HANDLE);
        expect(yOf(v)).toBeLessThan(h - HANDLE);
      }
    }
  });

  it('holds every level of a profile under a strong high', () => {
    const p = pressures(1060, 7200);
    expect(p[0]).toBeGreaterThan(P_BASE);
    const range = pressureRange(p);
    expect(range.base).toBe(1100);
    expect(range.top).toBeCloseTo((1100 * P_TOP) / P_BASE, 9);
    for (const [W, H] of SIZES) {
      const { h, yOf } = geometry(W, H, range);
      for (const v of p) {
        expect(yOf(v)).toBeGreaterThan(HANDLE);
        expect(yOf(v)).toBeLessThan(h - HANDLE);
      }
    }
  });

  it('leaves room at both ends and never magnifies the plot, whatever the surface pressure', () => {
    for (let surface = 550; surface <= 1090; surface += 1) {
      for (const scaleHeight of [6800, 7600, 8400]) {
        const p = pressures(surface, scaleHeight);
        const { base, top } = pressureRange(p);
        expect(top).toBeLessThanOrEqual(Math.min(...p) / 1.04);
        expect(base).toBeGreaterThanOrEqual(Math.max(...p) * 1.015);
        // It slides with its span unchanged, so the plot keeps its scale. Only the coldest air, where 5 km
        // takes up the most pressure, can need a little more.
        if (scaleHeight > 7000) expect(base / top).toBeCloseTo(P_BASE / P_TOP, 9);
        else expect(base / top).toBeGreaterThan(P_BASE / P_TOP - 1e-9);
      }
    }
  });

  it('slides little by little as the ground rises', () => {
    let last = DEFAULT_RANGE;
    for (let surface = 1000; surface >= 600; surface -= 1) {
      const range = pressureRange(pressures(surface));
      expect(range.top).toBeLessThanOrEqual(last.top);
      // At most 15 hPa at a time: 12 px in the tall plot.
      expect(last.top - range.top).toBeLessThan(15);
      last = range;
    }
    expect(last.top).toBeLessThan(300);
  });

  it('widens for a profile deeper than the usual span', () => {
    const { base, top } = pressureRange([1060, 700, 300]);
    expect(base).toBe(1100);
    expect(top).toBe(285);
  });

  it('does not change when the sounding is edited', () => {
    const p = pressures(700);
    const profile: Profile = { heights: fixtures.heights, t: p.map(() => -5), td: p.map(() => -9), u: p.map(() => 0), v: p.map(() => 0), p };
    const edited = editThermo(profile, 't', 4, 12, { sigma: 2, lockRh: true });
    expect(pressureRange(edited.p)).toEqual(pressureRange(profile.p));
  });
});

describe('geometry', () => {
  it('keeps the 0 °C isotherm inside the plot to the top of any range', () => {
    for (const surface of [600, 700, 850, 1013, 1060]) {
      const range = pressureRange(pressures(surface));
      for (const [W, H] of SIZES) {
        const { w, h, xOf, yOf } = geometry(W, H, range);
        expect(yOf(range.top)).toBeCloseTo(0, 9);
        expect(yOf(range.base)).toBeCloseTo(h, 9);
        expect(xOf(0, range.base)).toBeGreaterThan(0);
        expect(xOf(0, range.top)).toBeLessThan(w);
      }
    }
  });

  it('draws the isobars and adiabats of the range', () => {
    const [W, H] = SIZES[0];
    const low = geometry(W, H);
    expect(isobarsIn(low)).toEqual([1000, 925, 850, 700, 600, 500]);
    expect(adiabatsIn(low)).toEqual([250, 260, 270, 280, 290, 300, 310, 320, 330]);
    const high = geometry(W, H, pressureRange(pressures(700)));
    expect(isobarsIn(high)).toEqual([700, 600, 500, 400]);
    expect(adiabatsIn(high).at(-1)).toBe(360);
    const arctic = geometry(W, H, pressureRange(pressures(1060, 7200)));
    expect(isobarsIn(arctic)).toEqual([1050, 1000, 925, 850, 700, 600, 500]);
    expect(adiabatsIn(arctic)).toEqual(adiabatsIn(low));
  });

  it('leaves out an isobar whose label would touch the axis title', () => {
    // 400 hPa is 2.5% below the top of this range: 10 px down in the tall plot and 5 px in the short one.
    const range = { top: 390, base: (390 * P_BASE) / P_TOP };
    expect(isobarsIn(geometry(...SIZES[0], range))).toContain(400);
    expect(isobarsIn(geometry(...SIZES[2], range))).not.toContain(400);
  });
});
