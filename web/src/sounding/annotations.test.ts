import { describe, expect, it } from 'vitest';
import fixtures from '../testdata/fixtures.json';
import { buildAnnotations, labelBox, legendOf, type Box } from './annotations';
import type { Profile } from './profile';
import { DEFAULT_RANGE, geometry, M, pressureRange } from './skewtGeometry';
import { soundingLayers, zeroLevels } from './stats';
import { wetBulbProfile, wetBulbZeroHeight } from './wetBulb';

/** A profile at the fixture heights with a 2 degC dewpoint depression and a standard pressure fall-off. */
function profileOf(t: number[], heights: number[] = fixtures.heights, spreadC = 2, surfaceHpa = 1000): Profile {
  return {
    heights,
    t,
    td: t.map((v) => v - spreadC),
    u: t.map(() => 0),
    v: t.map(() => 0),
    p: heights.map((z) => surfaceHpa * Math.exp(-z / 8000)),
  };
}

/**
 * Plot sizes: the desktop panel in a tall window, a phone, where the plot is 400 px tall under the map, and
 * the desktop panel in a short window, where the plot is at its least height of 200 px.
 */
const PLOTS: [number, number][] = [
  [336 + M.left + M.right, 350 + M.top + M.bottom],
  [253 + M.left + M.right, 364 + M.top + M.bottom],
  [421, 200],
];
/** In the usual pressure range, 1050 to 450 hPa. */
const SIZES = PLOTS.map(([W, H]) => geometry(W, H));
const [DESKTOP, , SHORT] = SIZES;

/** The profile's own wet-bulb 0 °C level, and the wet-bulb temperature at its surface. */
function wetBulbOf(profile: Profile) {
  const tw = wetBulbProfile(profile);
  return { zero: wetBulbZeroHeight(tw, profile.heights), surface: tw[0] };
}

/**
 * The annotations as the skew-T asks for them: with the 0 °C levels of the profile, and clear of the legend.
 * `wetBulb`: with the wet-bulb trace drawn, which adds a row to the legend and the height of its 0 °C level.
 */
function annotate(profile: Profile, geom = DESKTOP, wetBulb = false) {
  const layers = soundingLayers(profile.t, profile.heights);
  const key = wetBulb ? wetBulbOf(profile) : null;
  const legend = legendOf(profile, layers, key);
  const options = { zeroLevels: zeroLevels(profile.t, profile.heights), avoid: [legend.box], wetBulbZero: key?.zero };
  return { ...buildAnnotations(profile, layers, geom, options), legend };
}
const text = (profile: Profile, geom = DESKTOP) => annotate(profile, geom).labels.map((l) => `${l.kind}:${l.lines.join('|')}`);

const apart = (a: Box, b: Box) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;

/** Every label inside the plot, clear of the legend and of every other label, at every size, with the wet-bulb trace off and on. */
function expectTidy(profile: Profile, what = '') {
  // Over high ground or under a strong high the skew-T draws the profile in a range of its own. The layout is
  // held to the usual range there too, where part of such a profile is outside the plot.
  const range = pressureRange(profile.p);
  const drawn = range === DEFAULT_RANGE ? [] : PLOTS.map(([W, H]) => geometry(W, H, range));
  for (const [geom, wetBulb] of [...SIZES, ...drawn].flatMap((g) => [[g, false], [g, true]] as const)) {
    const { labels, legend } = annotate(profile, geom, wetBulb);
    const boxes = labels.map(labelBox);
    const where = `${what} ${geom.w}x${geom.h}${wetBulb ? ' with wet-bulb' : ''}`;
    boxes.forEach((b, i) => {
      const name = `${labels[i].lines.join(' ')} ${where}`;
      expect(b.x0, name).toBeGreaterThanOrEqual(0);
      expect(b.x1, name).toBeLessThanOrEqual(geom.w);
      expect(b.y0, name).toBeGreaterThanOrEqual(0);
      expect(b.y1, name).toBeLessThanOrEqual(geom.h);
      expect(apart(b, legend.box), `${name} over the legend`).toBe(true);
      for (let j = i + 1; j < boxes.length; j++) {
        expect(apart(b, boxes[j]), `${labels[i].lines.join(' ')} over ${labels[j].lines.join(' ')} ${where}`).toBe(true);
      }
    });
  }
}

/** A repeatable stream of numbers between 0 and 1. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const Z = fixtures.heights;
/** Steps of temperature up the profile: `[top of the step in metres, degC]`, then a fall of 1 degC per 300 m. */
const steps = (...parts: [number, number][]) =>
  Z.map((h) => {
    const part = parts.find(([top]) => h < top);
    return part ? part[1] : -3 - (h - parts[parts.length - 1][0]) / 300;
  });

describe('buildAnnotations', () => {
  it('labels each layer, its extreme, each 0 °C level and the surface', () => {
    const heights = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500];
    const profile = profileOf([-2, -3, -1, 1, 3, 1, -1, -3, -5, -7, -9], heights);
    const a = annotate(profile);
    expect(a.labels.map((l) => `${l.kind}:${l.lines.join('|')}`)).toEqual([
      'layer:Refreezing|42 J/kg · 625 m',
      'extreme:−3.0 °C',
      'layer:Melting|40 J/kg · 750 m',
      'extreme:3.0 °C',
      'crossing:625 m',
      'crossing:1375 m',
      'surface:Sfc −2.0 °C',
    ]);
    expect(a.crossings).toHaveLength(2);
    // Heights of the 0 °C levels are at the right-hand edge, at the end of a guide line from the crossing.
    for (const [k, l] of a.labels.filter((x) => x.kind === 'crossing').entries()) {
      expect(l.anchor).toBe('end');
      expect(l.x).toBeGreaterThan(DESKTOP.w - 5);
      expect(a.crossings[k].guideTo).toBeGreaterThan(a.crossings[k].x);
      expect(l.y).toBeCloseTo(a.crossings[k].y, 6);
    }
    expect(a.extremes.map((e) => e.warm)).toEqual([false, true]);
    // Melting is written to the right of the trace and refreezing to the left of the dewpoint.
    const [cold, , warm] = a.labels;
    expect(warm.anchor).toBe('start');
    expect(warm.x).toBeGreaterThan(warm.ax);
    expect(cold.anchor).toBe('end');
    expect(cold.x).toBeLessThan(cold.ax);
  });

  it('leaves the extreme to the surface label when the surface is the extreme', () => {
    const a = annotate(profileOf([4, 3, 1, -1, -3], [0, 250, 500, 750, 1000]));
    expect(a.extremes).toEqual([]);
    expect(a.labels.map((l) => l.kind)).toEqual(['layer', 'crossing', 'surface']);
  });

  it('labels only the surface when the profile never reaches 0 °C', () => {
    const a = annotate(profileOf(Z.map((z) => -3 - z / 250)));
    expect(a.labels.map((l) => l.lines[0])).toEqual(['Sfc −3.0 °C']);
    expect(a.legend.rows).toEqual([{ name: 'All below 0 °C' }]);
  });

  it('keeps the labels apart and inside the plot for the fixture profiles', () => {
    for (const { t } of fixtures.stats) expectTidy(profileOf(t));
  });

  it('keeps them apart for thin layers, layers near the ground, dry air and high ground', () => {
    const thin = Z.map((h) => (h === 1000 ? 0.4 : h < 1000 ? -1 - h / 500 : -2 - (h - 1000) / 300));
    expectTidy(profileOf(thin));
    const shallow = Z.map((h) => (h === 0 ? -0.5 : h <= 500 ? 2 : h <= 1000 ? -1 : h <= 1500 ? 1.5 : -3 - h / 500));
    expectTidy(profileOf(shallow));
    expectTidy(profileOf(shallow, Z, 25));
    expectTidy(profileOf(shallow, Z, 2, 830));
    const warmAloft = Z.map((h) => (h < 3500 ? 6 - h / 700 : h < 4500 ? 1.2 : -4));
    expectTidy(profileOf(warmAloft));
  });

  it('keeps the labels out of the legend', () => {
    // High ground puts a warm layer level with the legend, where its name used to be written across it.
    const four = steps([250, 1], [750, -2], [1500, 3], [2250, -2], [3000, 2.5]);
    const before = buildAnnotations(profileOf(four, Z, 2, 700), soundingLayers(four, Z), SHORT);
    const legend = legendOf({ t: four }, soundingLayers(four, Z));
    expect(before.labels.some((l) => !apart(labelBox(l), legend.box))).toBe(true);
    expectTidy(profileOf(four, Z, 2, 700), 'four layers at 700 hPa');
    expectTidy(profileOf(steps([500, -3], [2000, 3]), Z, 2, 754), 'two layers at 754 hPa');
  });

  it('never writes a label off the top of the plot', () => {
    // Three and four layers in dry air, where the refreezing labels have no room on the left and join the
    // melting ones on the right: more than the 200 px plot can hold.
    const three = steps([500, -2], [1250, 3], [2000, -2], [2750, 2.5]);
    const four = steps([250, 1], [750, -2], [1500, 3], [2250, -2], [3000, 2.5]);
    expectTidy(profileOf(three, Z, 25, 974), 'three layers, dry');
    expectTidy(profileOf(four, Z, 25), 'four layers, dry');
    // Room is made by leaving out temperatures, thinnest layer first; their rings stay.
    const full = annotate(profileOf(four, Z, 25), DESKTOP);
    const short = annotate(profileOf(four, Z, 25), SHORT);
    const kinds = (a: typeof full, kind: string) => a.labels.filter((l) => l.kind === kind).length;
    expect(kinds(short, 'extreme')).toBeLessThan(kinds(full, 'extreme'));
    expect(short.extremes).toHaveLength(full.extremes.length);
    for (const kind of ['layer', 'crossing', 'surface']) expect(kinds(short, kind)).toBe(kinds(full, kind));
  });

  it('holds the surface label inside the plot in the coldest and warmest air', () => {
    // -35 degC is to the left of the plot, which starts at -30.
    const arctic = profileOf(Z.map((h) => -35 + h / 1000), Z, 2, 1020);
    expectTidy(arctic, 'arctic');
    const [sfc] = annotate(arctic).labels;
    expect(sfc.lines).toEqual(['Sfc −35.0 °C']);
    // Its place is off the scale, where the handle waits at the edge, so no line is drawn out to it.
    expect(sfc.leader).toBe(false);
    expectTidy(profileOf(Z.map((h) => 39 - h / 150), Z, 1, 1045), 'hot');
    // Under a strong high, where the plot reaches below 1050 hPa to hold the surface.
    expectTidy(profileOf(Z.map((h) => -24 - h / 300), Z, 2, 1062), 'arctic high');
  });

  it('does not call air at exactly 0 °C a refreezing layer', () => {
    const heights = [0, 250, 500, 750, 1000];
    const profile = profileOf([1, 0, 0, 0, -2], heights);
    expect(soundingLayers(profile.t, heights).map((l) => [l.warm, l.base, l.top])).toEqual([[true, 0, 250]]);
    // The stretch at 0 °C is marked at its foot and its top, not at the level inside it.
    expect(zeroLevels(profile.t, heights)).toEqual([250, 750]);
    expect(text(profile)).toEqual(['layer:Melting|4 J/kg · 250 m', 'crossing:250 m', 'crossing:750 m', 'surface:Sfc 1.0 °C']);
    expect(annotate(profile).legend.rows).toEqual([]);
  });

  it('labels nothing that is above the top of the plot', () => {
    // With the surface at 690 hPa the levels above about 3.4 km are over the 450 hPa top.
    const t = Z.map((h) => (h < 3000 ? -4 : h < 4500 ? 3 : -5));
    const profile = profileOf(t, Z, 2, 690);
    const a = annotate(profile);
    expect(soundingLayers(t, Z)).toHaveLength(2);
    // The melting layer's top and its warmest level are out of sight: no height, ring or temperature for them.
    expect(a.labels.filter((l) => l.kind === 'crossing').map((l) => l.lines[0])).toEqual(['2893 m']);
    expect(a.labels.every((l) => !l.leader || (l.ay >= 0 && l.ay <= DESKTOP.h))).toBe(true);
    expectTidy(profile, '690 hPa');
  });

  it('gives a line to a layer name that had to leave its thin layer, and to a height nudged off its guide', () => {
    // A warm layer one level thick: its name cannot sit beside both it and its temperature.
    const thin = Z.map((h) => (h === 1500 ? 1 : -2 - h / 1000));
    const a = annotate(profileOf(thin));
    const name = a.labels.find((l) => l.kind === 'layer' && l.tone === 'warm')!;
    expect(name.leader).toBe(true);
    // Two 0 °C levels closer together than a line of text: one height moves, and is joined to its guide.
    const heights = a.labels.filter((l) => l.kind === 'crossing');
    const moved = heights.filter((l, k) => Math.abs(l.y - a.crossings[a.crossings.length - heights.length + k].y) > 0.5);
    for (const l of moved) expect(l.leader).toBe(true);
  });

  it('keeps the labels apart, inside the plot and out of the legend for a thousand winter profiles', () => {
    const rnd = random(20261214);
    const between = (lo: number, hi: number) => lo + rnd() * (hi - lo);
    for (let n = 0; n < 1000; n++) {
      // A lapse rate with up to four warm or cold bulges on it, over ground from the Rockies to sea level.
      const sfc = between(-10, 8);
      const lapse = between(2, 7);
      const bulges = Array.from({ length: Math.floor(between(0, 5)) }, () => ({ a: between(-8, 10), c: between(0, 4000), s: between(200, 900) }));
      const t = Z.map((h) => sfc - (lapse * h) / 1000 + bulges.reduce((sum, b) => sum + b.a * Math.exp(-(((h - b.c) / b.s) ** 2)), 0));
      const dry = between(0, 25);
      const profile = profileOf(t, Z, dry, between(690, 1045));
      profile.td = t.map((v, k) => v - dry * (0.3 + 0.7 * Math.abs(Math.sin(k / 3 + n))));
      expectTidy(profile, `profile ${n}`);
    }
  });
});

describe('buildAnnotations with the wet-bulb trace', () => {
  const heights = [0, 250, 500, 750, 1000, 1250, 1500];
  // Above freezing to 500 m, in air dry enough that the wet-bulb is 0 °C well below that.
  const dry = profileOf([3, 1.5, 0, -1.5, -3, -4.5, -6], heights, 5);

  it('writes the height of its 0 °C level at the edge, on a guide line from where the trace meets 0 °C', () => {
    const wbz = wetBulbOf(dry).zero!;
    expect(wbz).toBeGreaterThan(0);
    expect(wbz).toBeLessThan(250);
    const a = annotate(dry, DESKTOP, true);
    const label = a.labels.find((l) => l.kind === 'wetbulb')!;
    expect(label.lines).toEqual([`Wet-bulb ${wbz.toFixed(0)} m`]);
    expect(label.tone).toBe('wet');
    expect(label.anchor).toBe('end');
    expect(label.x).toBeGreaterThan(DESKTOP.w - 5);
    expect(label.leader).toBe(false);
    expect(a.crossings.filter((c) => c.wet)).toHaveLength(1);
    const mark = a.crossings.find((c) => c.wet)!;
    // On the 0 °C line, below the 0 °C level of the temperature.
    const freezing = a.crossings.find((c) => !c.wet)!;
    expect(mark.y).toBeGreaterThan(freezing.y);
    expect(mark.x).toBeLessThan(freezing.x);
    expect(mark.y).toBeCloseTo(label.y, 6);
    expect(mark.guideTo).toBeCloseTo(labelBox(label).x0 - 3, 6);
    // The rest of the plot says what it said without the trace.
    const without = annotate(dry);
    expect(a.labels.filter((l) => l.kind !== 'wetbulb').map((l) => l.lines)).toEqual(without.labels.map((l) => l.lines));
    expect(without.crossings.some((c) => c.wet)).toBe(false);
    expect(without.legend.wetBulb).toBeNull();
    // The legend has the trace's key, and leaves the height to the plot.
    expect(a.legend.wetBulb).toEqual({ all: null, height: `0 °C at ${wbz.toFixed(0)} m` });
    expect(a.legend.h).toBe(without.legend.h + 13);
  });

  it('keeps the two heights apart in saturated air, where the two levels are one', () => {
    const saturated = profileOf([2, 1, 0.5, -1.5, -3, -4.5, -6], heights, 0);
    expect(wetBulbOf(saturated).zero).toBeCloseTo(soundingLayers(saturated.t, heights)[0].top, 6);
    const a = annotate(saturated, DESKTOP, true);
    const [freezing, wet] = [a.labels.find((l) => l.kind === 'crossing')!, a.labels.find((l) => l.kind === 'wetbulb')!];
    expect(Math.abs(wet.y - freezing.y)).toBeGreaterThanOrEqual(11.5);
    // One of them is off the guide line they share, and is joined to it.
    expect(freezing.leader || wet.leader).toBe(true);
    expectTidy(saturated, 'saturated');
  });

  it('goes beside the traces where the 0 °C line is too near the edge for a guide line', () => {
    const warm = profileOf(Z.map((h) => 14 - h / 300), Z, 3);
    expect(wetBulbOf(warm).zero).toBeGreaterThan(3000);
    const [, PHONE] = SIZES;
    const a = annotate(warm, PHONE, true);
    const mark = a.crossings.find((c) => c.wet)!;
    expect(mark.guideTo).toBeUndefined();
    // Left of the dewpoint trace, which is left of the mark.
    expect(labelBox(a.labels.find((l) => l.kind === 'wetbulb')!).x1).toBeLessThan(mark.x);
    expectTidy(warm, 'warm');
  });

  it('says in the legend when the trace has no 0 °C level, unless the legend already says so of the temperature', () => {
    // A shallow layer above freezing that the dry air would cool below it: the case the trace is for.
    const shallow = profileOf([1.5, -0.5, -3, -5, -7, -9, -11], heights, 6);
    const a = annotate(shallow, DESKTOP, true);
    expect(a.legend.wetBulb).toEqual({ all: 'all below 0 °C', height: null });
    expect(a.labels.some((l) => l.kind === 'wetbulb')).toBe(false);
    expect(a.crossings.some((c) => c.wet)).toBe(false);
    const cold = annotate(profileOf(heights.map((z) => -3 - z / 250), heights), DESKTOP, true);
    expect(cold.legend.rows).toEqual([{ name: 'All below 0 °C' }]);
    expect(cold.legend.wetBulb).toEqual({ all: null, height: null });
  });

  it('gives way first where the labels will not all fit, leaving its mark and the height to the legend', () => {
    // Four layers in dry air on the shortest plot, which already has to leave temperatures out.
    const four = profileOf(steps([250, 1], [750, -2], [1500, 3], [2250, -2], [3000, 2.5]), Z, 25);
    const layers = soundingLayers(four.t, Z);
    const legend = legendOf(four, layers, { zero: 2900, surface: 0.5 });
    const options = { zeroLevels: zeroLevels(four.t, Z), avoid: [legend.box] };
    const a = buildAnnotations(four, layers, SHORT, { ...options, wetBulbZero: 2900 });
    expect(a.labels.some((l) => l.kind === 'wetbulb')).toBe(false);
    expect(a.crossings.filter((c) => c.wet)).toEqual([{ x: expect.any(Number), y: expect.any(Number), wet: true }]);
    expect(legend.wetBulb!.height).toBe('0 °C at 2900 m');
    // Nothing else is lost to it: the other labels are those of the plot without the trace's height.
    expect(a.labels).toEqual(buildAnnotations(four, layers, SHORT, options).labels);
    // The same sounding has room for it in the tall plot.
    expect(buildAnnotations(four, layers, DESKTOP, { ...options, wetBulbZero: 2900 }).labels.some((l) => l.kind === 'wetbulb')).toBe(true);
  });

  it('keeps room in the legend for the height, whether or not it is written there', () => {
    const layers = soundingLayers(dry.t, heights);
    const plain = legendOf(dry, layers);
    const withKey = legendOf(dry, layers, { zero: 4321, surface: 1 });
    expect(withKey.keyRows).toBe(2);
    expect(withKey.w).toBeGreaterThanOrEqual(plain.w);
    expect(withKey.box.y1 - plain.box.y1).toBe(13);
  });
});
