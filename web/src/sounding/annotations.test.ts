import { describe, expect, it } from 'vitest';
import fixtures from '../testdata/fixtures.json';
import { buildAnnotations, labelBox } from './annotations';
import type { Profile } from './profile';
import { geometry, M } from './skewtGeometry';
import { soundingLayers } from './stats';
import { wetBulbProfile, wetBulbZeroHeight } from './wetBulb';

/** A profile at the fixture heights with a 2 degC dewpoint depression and a standard pressure fall-off. */
function profileOf(t: number[], heights: number[] = fixtures.heights, spreadC = 2): Profile {
  return {
    heights,
    t,
    td: t.map((v) => v - spreadC),
    u: t.map(() => 0),
    v: t.map(() => 0),
    p: heights.map((z) => 1000 * Math.exp(-z / 8000)),
  };
}

/**
 * Plot sizes: the desktop panel in a tall window, a phone, where the plot is 400 px tall under the map, and
 * the desktop panel in a short window, where the plot is at its least height of 200 px.
 */
const SIZES = [
  geometry(336 + M.left + M.right, 350 + M.top + M.bottom),
  geometry(253 + M.left + M.right, 364 + M.top + M.bottom),
  geometry(421, 200),
];

/** The profile's own wet-bulb 0 °C level, as the skew-T passes it when the wet-bulb trace is drawn. */
const wetBulbZeroOf = (profile: Profile) => wetBulbZeroHeight(wetBulbProfile(profile), profile.heights);

/** No label leaves the plot or covers another, with the wet-bulb trace off and (`wetBulbZero`) on. */
function expectTidy(profile: Profile, wetBulbZero: number | null = null) {
  if (wetBulbZero === null) {
    const own = wetBulbZeroOf(profile);
    if (own !== null) expectTidy(profile, own);
  }
  for (const geom of SIZES) {
    const { labels } = buildAnnotations(profile, soundingLayers(profile.t, profile.heights), geom, wetBulbZero);
    const boxes = labels.map(labelBox);
    for (const b of boxes) {
      expect(b.x0).toBeGreaterThanOrEqual(0);
      expect(b.x1).toBeLessThanOrEqual(geom.w);
      expect(b.y0).toBeGreaterThanOrEqual(0);
      expect(b.y1).toBeLessThanOrEqual(geom.h);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
        expect(apart, `${labels[i].lines.join(' ')} over ${labels[j].lines.join(' ')}`).toBe(true);
      }
    }
  }
}

describe('buildAnnotations', () => {
  it('labels each layer, its extreme, each 0 °C level and the surface', () => {
    const heights = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500];
    const profile = profileOf([-2, -3, -1, 1, 3, 1, -1, -3, -5, -7, -9], heights);
    const a = buildAnnotations(profile, soundingLayers(profile.t, heights), SIZES[0]);
    const text = a.labels.map((l) => `${l.kind}:${l.lines.join('|')}`);
    expect(text).toEqual([
      'layer:Refreezing|42 J/kg · 625 m',
      'extreme:−3.0 °C',
      'crossing:625 m',
      'layer:Melting|40 J/kg · 750 m',
      'extreme:3.0 °C',
      'crossing:1375 m',
      'surface:Sfc −2.0 °C',
    ]);
    expect(a.crossings).toHaveLength(2);
    // Heights of the 0 °C levels are at the right-hand edge, at the end of a guide line from the crossing.
    for (const [k, l] of a.labels.filter((x) => x.kind === 'crossing').entries()) {
      expect(l.anchor).toBe('end');
      expect(l.x).toBeGreaterThan(SIZES[0].w - 5);
      expect(a.crossings[k].guideTo).toBeGreaterThan(a.crossings[k].x);
      expect(l.y).toBeCloseTo(a.crossings[k].y, 6);
    }
    expect(a.extremes.map((e) => e.warm)).toEqual([false, true]);
    // Melting is written to the right of the trace and refreezing to the left of the dewpoint.
    const [cold, , , warm] = a.labels;
    expect(warm.anchor).toBe('start');
    expect(warm.x).toBeGreaterThan(warm.ax);
    expect(cold.anchor).toBe('end');
    expect(cold.x).toBeLessThan(cold.ax);
  });

  it('leaves the extreme to the surface label when the surface is the extreme', () => {
    const profile = profileOf([4, 3, 1, -1, -3], [0, 250, 500, 750, 1000]);
    const a = buildAnnotations(profile, soundingLayers(profile.t, profile.heights), SIZES[0]);
    expect(a.extremes).toEqual([]);
    expect(a.labels.map((l) => l.kind)).toEqual(['layer', 'crossing', 'surface']);
  });

  it('labels only the surface when the profile never reaches 0 °C', () => {
    const profile = profileOf(fixtures.heights.map((z) => -3 - z / 250));
    const a = buildAnnotations(profile, [], SIZES[0]);
    expect(a.labels.map((l) => l.lines[0])).toEqual(['Sfc −3.0 °C']);
  });

  it('keeps the labels apart and inside the plot for the fixture profiles', () => {
    for (const { t } of fixtures.stats) expectTidy(profileOf(t));
  });

  it('keeps them apart for thin layers, layers near the ground, dry air and high ground', () => {
    const z = fixtures.heights;
    const thin = z.map((h) => (h === 1000 ? 0.4 : h < 1000 ? -1 - h / 500 : -2 - (h - 1000) / 300));
    expectTidy(profileOf(thin));
    const shallow = z.map((h) => (h === 0 ? -0.5 : h <= 500 ? 2 : h <= 1000 ? -1 : h <= 1500 ? 1.5 : -3 - h / 500));
    expectTidy(profileOf(shallow));
    expectTidy(profileOf(shallow, z, 25));
    const high: Profile = { ...profileOf(shallow), p: z.map((h) => 830 * Math.exp(-h / 8000)) };
    expectTidy(high);
    const warmAloft = z.map((h) => (h < 3500 ? 6 - h / 700 : h < 4500 ? 1.2 : -4));
    expectTidy(profileOf(warmAloft));
  });

  describe('with the wet-bulb 0 °C level', () => {
    // Above freezing to 500 m in air dry enough that the wet-bulb is 0 °C well below that.
    const heights = [0, 250, 500, 750, 1000, 1250, 1500];
    const dry = profileOf([3, 1.5, 0, -1.5, -3, -4.5, -6], heights, 5);

    it('writes its height at the edge, on a guide line from where the wet-bulb trace meets 0 °C', () => {
      const wbz = wetBulbZeroOf(dry)!;
      expect(wbz).toBeGreaterThan(0);
      expect(wbz).toBeLessThan(250);
      const geom = SIZES[0];
      const a = buildAnnotations(dry, soundingLayers(dry.t, heights), geom, wbz);
      const label = a.labels.find((l) => l.kind === 'wetbulb')!;
      expect(label.lines).toEqual([`Wet-bulb ${wbz.toFixed(0)} m`]);
      expect(label.tone).toBe('wet');
      expect(label.anchor).toBe('end');
      expect(label.x).toBeGreaterThan(geom.w - 5);
      const mark = a.crossings.find((c) => c.wet)!;
      // On the 0 °C line, below the 0 °C level of the temperature.
      const freezing = a.crossings.find((c) => !c.wet)!;
      expect(mark.y).toBeGreaterThan(freezing.y);
      expect(mark.x).toBeLessThan(freezing.x);
      expect(mark.guideTo).toBeCloseTo(labelBox(label).x0 - 3, 6);
      expect(a.crossings.filter((c) => c.wet)).toHaveLength(1);
      // The rest of the plot says what it said without it.
      const without = buildAnnotations(dry, soundingLayers(dry.t, heights), geom);
      expect(a.labels.filter((l) => l.kind !== 'wetbulb').map((l) => l.lines)).toEqual(without.labels.map((l) => l.lines));
      expect(without.crossings.some((c) => c.wet)).toBe(false);
    });

    it('keeps the two heights apart in saturated air, where the levels are the same', () => {
      const saturated = profileOf([2, 1, 0.5, -1.5, -3, -4.5, -6], heights, 0);
      const wbz = wetBulbZeroOf(saturated)!;
      expect(wbz).toBeCloseTo(soundingLayers(saturated.t, heights)[0].top, 6);
      expectTidy(saturated);
    });

    it('goes beside the traces where the 0 °C line is too near the edge for a guide line', () => {
      const z = fixtures.heights;
      const warm = profileOf(z.map((h) => 14 - h / 300), z, 3);
      const wbz = wetBulbZeroOf(warm)!;
      expect(wbz).toBeGreaterThan(3000);
      const phone = SIZES[1];
      const a = buildAnnotations(warm, soundingLayers(warm.t, z), phone, wbz);
      const mark = a.crossings.find((c) => c.wet)!;
      expect(mark.guideTo).toBeUndefined();
      const label = a.labels.find((l) => l.kind === 'wetbulb')!;
      // Left of the dewpoint trace, which is left of the mark.
      expect(labelBox(label).x1).toBeLessThan(mark.x);
      expectTidy(warm);
    });

    it('keeps the labels apart and inside the plot wherever the level is', () => {
      const z = fixtures.heights;
      const top = z[z.length - 1];
      const shallow = z.map((h) => (h === 0 ? -0.5 : h <= 500 ? 2 : h <= 1000 ? -1 : h <= 1500 ? 1.5 : -3 - h / 500));
      const profiles = [...fixtures.stats.map(({ t }) => profileOf(t)), profileOf(shallow), profileOf(shallow, z, 25)];
      for (const profile of profiles) {
        for (let wbz = 25; wbz < top; wbz += 75) expectTidy(profile, wbz);
      }
    });

    it('marks the level but leaves its height to the legend where the plot is too full for one more label', () => {
      // Four layers in the lowest 1.5 km, on the shortest plot.
      const z = fixtures.heights;
      const shallow = profileOf(z.map((h) => (h === 0 ? -0.5 : h <= 500 ? 2 : h <= 1000 ? -1 : h <= 1500 ? 1.5 : -3 - h / 500)), z, 25);
      const layers = soundingLayers(shallow.t, z);
      const a = buildAnnotations(shallow, layers, SIZES[2], 1000);
      expect(a.labels.some((l) => l.kind === 'wetbulb')).toBe(false);
      expect(a.crossings.filter((c) => c.wet)).toEqual([{ x: expect.any(Number), y: expect.any(Number), wet: true }]);
      expect(a.labels).toEqual(buildAnnotations(shallow, layers, SIZES[2]).labels);
      // The same sounding has room for it in the taller plots.
      for (const geom of SIZES.slice(0, 2)) {
        expect(buildAnnotations(shallow, layers, geom, 1000).labels.some((l) => l.kind === 'wetbulb')).toBe(true);
      }
    });
  });
});
