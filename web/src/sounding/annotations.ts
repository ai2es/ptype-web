/**
 * The melting and refreezing values written on the skew-T, and the height of the wet-bulb 0 °C level: what
 * each label says and where it goes. Pure geometry, so the placement can be tested without drawing anything.
 */
import type { Profile } from './profile';
import type { Geometry } from './skewtGeometry';
import type { Layer } from './stats';

/** Height of one line of label text, px. */
export const LINE_H = 11.5;
/**
 * Widths of the characters the labels use, px, measured in the site's font at the labels' 10 px. The layout
 * runs without a browser to measure the text, and one width for every character was a fifth too wide, which
 * sent labels round each other for no reason.
 */
const WIDTHS: Record<string, number> = {
  0: 6.3, 1: 3.2, 2: 5.8, 3: 5.9, 4: 6.3, 5: 6.3, 6: 6.4, 7: 5.5, 8: 6.3, 9: 6.3,
  ' ': 2.7, '·': 2.1, '.': 2.1, '/': 4.8, '°': 4.1, '−': 5.5,
  '-': 5.5, A: 6.7, C: 7.7, D: 7.1, J: 5.3, M: 9, R: 6.4, S: 5.9, T: 5.4, W: 9.8,
  a: 6.8, b: 6.8, c: 6.1, d: 6.8, e: 6.2, f: 3.4, g: 6.8, h: 6.4, i: 2.8, k: 5.2, l: 2.8, m: 10.3, n: 6.6,
  o: 6.4, p: 6.8, r: 4, t: 3.9, u: 6.4, v: 5.6, w: 8.2, z: 4.8,
};
/** Anything not in the table. */
const DEFAULT_W = 6.3;
export const textWidth = (s: string) => [...s].reduce((a, c) => a + (WIDTHS[c] ?? DEFAULT_W), 0);
/** Clear space between a label and the handle or trace it sits beside. */
const OFFSET = 9;
const GAP = 1.5;
const EDGE = 2;

/** `wet`: about the wet-bulb trace, and drawn in its colour. */
export type Tone = 'warm' | 'cold' | 'plain' | 'wet';

export interface Label {
  kind: 'layer' | 'crossing' | 'extreme' | 'surface' | 'wetbulb';
  tone: Tone;
  /** The point of the plot the label is about. */
  ax: number;
  ay: number;
  /** The edge of the text nearest that point, and the middle of the block of lines. */
  x: number;
  y: number;
  anchor: 'start' | 'end';
  lines: string[];
  /** Set when the label had to move away from its point, so a line joins them. */
  leader: boolean;
}

/** A rectangle of the plot, px. */
export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Annotations {
  labels: Label[];
  /** Where the temperature trace meets 0 °C, and (`wet`) the highest level where the wet-bulb trace does. */
  crossings: { x: number; y: number; /** Where the guide line to the height at the edge ends, if it has one. */ guideTo?: number; wet?: boolean }[];
  /** The warmest level of each melting layer and the coldest of each refreezing one. */
  extremes: { x: number; y: number; warm: boolean }[];
}

/** Degrees with a real minus sign, and no "-0.0". */
export function degrees(v: number): string {
  const s = v.toFixed(1);
  return `${Number(s) === 0 ? '0.0' : s.replace('-', '−')} °C`;
}
export const metres = (z: number) => `${z.toFixed(0)} m`;
/**
 * Energy in whole J/kg, cut as the statistics cut it, and depth rounded like the heights of the 0 °C levels
 * written beside it, so a layer from the ground to 80 m is 80 m deep.
 */
export const layerValues = (l: Pick<Layer, 'energy' | 'depth'>) => `${Math.trunc(l.energy)} J/kg · ${metres(l.depth)}`;

/** Temperature, dewpoint and pressure at a height between the profile's levels. */
function levelAt(p: Profile, z: number) {
  const hs = p.heights;
  let k = 0;
  while (k < hs.length - 2 && hs[k + 1] < z) k++;
  const f = Math.min(1, Math.max(0, (z - hs[k]) / (hs[k + 1] - hs[k])));
  const mix = (a: number, b: number) => a + f * (b - a);
  return {
    t: mix(p.t[k], p.t[k + 1]),
    td: mix(p.td[k], p.td[k + 1]),
    // Linear in log pressure, as the shaded areas are split at a crossing.
    p: Math.exp(mix(Math.log(p.p[k]), Math.log(p.p[k + 1]))),
  };
}

/** Layer names are drawn in a heavier weight, which runs a little wider. */
const BOLD = 1.04;
export const labelWidth = (l: Pick<Label, 'lines' | 'kind'>) =>
  Math.max(...l.lines.map((s, n) => textWidth(s) * (l.kind === 'layer' && l.lines.length > 1 && n === 0 ? BOLD : 1)));
const labelHeight = (l: Pick<Label, 'lines'>) => l.lines.length * LINE_H;

/** The rectangle a label covers. */
export function labelBox(l: Label): Box {
  const wd = labelWidth(l);
  const ht = labelHeight(l);
  const x0 = l.anchor === 'start' ? l.x : l.x - wd;
  return { x0, x1: x0 + wd, y0: l.y - ht / 2, y1: l.y + ht / 2 };
}

/** Legend in the plot's upper-left corner: where it is, its padding, the height of a row and the length of a colour swatch, px. */
export const LEGEND = { x: 5, y: 5, pad: 6, row: 13, swatch: 14 };

/** The wet-bulb trace, when it is drawn. */
export interface WetBulbKey {
  /** Height of the highest level where the wet-bulb temperature is 0 °C, metres, or null if there is none. */
  zero: number | null;
  /** Wet-bulb temperature at the surface, deg C: with no 0 °C level, which side of 0 °C the trace is on. */
  surface: number;
}

/**
 * What the legend holds and how big that makes it: the key to the two traces, a second row for the wet-bulb
 * trace when that is drawn, and under them what has no one place on the plot. The labels keep clear of its box.
 */
export function legendOf(profile: Pick<Profile, 't'>, layers: Layer[], wetBulbKey: WetBulbKey | null = null) {
  const rows: { name: string; value?: string; tone?: 'warm' | 'cold' }[] = [];
  const total = (ls: Layer[]) => layerValues({ energy: ls.reduce((a, l) => a + l.energy, 0), depth: ls.reduce((a, l) => a + l.depth, 0) });
  const warm = layers.filter((l) => l.warm);
  const cold = layers.filter((l) => !l.warm);
  if (warm.length > 1) rows.push({ name: 'Total melting', value: total(warm), tone: 'warm' });
  if (cold.length > 1) rows.push({ name: 'Total refreezing', value: total(cold), tone: 'cold' });
  // Said when there is nothing to label, so an empty plot reads as a result.
  if (!layers.length && profile.t.every((v) => v <= 0)) rows.push({ name: 'All below 0 °C' });
  else if (!layers.length && profile.t.every((v) => v >= 0)) rows.push({ name: 'All above 0 °C' });
  /** Where the dewpoint swatch starts, after the temperature one and its name. */
  const dewpointX = LEGEND.pad + LEGEND.swatch + 4 + textWidth('Temperature') + 10;
  // Beside the wet-bulb's key: that the trace has no 0 °C level to mark (`all`), unless a row already says the
  // whole profile is on that side, or the height of that level (`height`), which the skew-T writes here only
  // when it is not written on the plot. Room is kept for either, so the box does not depend on where the labels went.
  let wetBulb: { all: string | null; height: string | null } | null = null;
  if (wetBulbKey) {
    const side = wetBulbKey.surface > 0 ? 'above 0 °C' : 'below 0 °C';
    wetBulb = wetBulbKey.zero !== null
      ? { all: null, height: `0 °C at ${metres(wetBulbKey.zero)}` }
      : { all: rows.some((r) => r.name.endsWith(side)) ? null : `all ${side}`, height: null };
  }
  const wetBulbNote = wetBulb?.all ?? wetBulb?.height;
  const keyRows = wetBulb ? 2 : 1;
  const w = 2 * LEGEND.pad + Math.max(
    dewpointX - LEGEND.pad + LEGEND.swatch + 4 + textWidth('Dewpoint'),
    wetBulb ? LEGEND.swatch + 4 + textWidth('Wet-bulb') + (wetBulbNote ? 4 + BOLD * textWidth(wetBulbNote) : 0) : 0,
    ...rows.map((r) => textWidth(r.name) + (r.value ? 3 + BOLD * textWidth(r.value) : 0)),
  );
  const h = (keyRows + rows.length) * LEGEND.row + 5;
  return { rows, keyRows, wetBulb, dewpointX, w, h, box: { x0: LEGEND.x, y0: LEGEND.y, x1: LEGEND.x + w, y1: LEGEND.y + h } as Box };
}

interface Draft extends Label {
  /** Height of the label's point, metres, used to find the traces beside it. */
  z: number;
  /** Where the label was meant to go: one that ends up elsewhere gets a line back to its point. */
  home: number;
  /** For a layer's name and its temperature: how tall the layer is on the plot, px. The thinnest give way first when the labels will not all fit. */
  rank?: number;
  /** Set for the wet-bulb's height when it is at the right-hand edge, as the heights of the 0 °C levels are. */
  edge?: boolean;
}
/** A height at the right-hand edge, on its guide line: the labels around the trace make room for these. */
const atEdge = (d: Pick<Draft, 'kind' | 'edge'>) => d.kind === 'crossing' || d.edge === true;

export interface AnnotationOptions {
  /** Heights of the 0 °C levels to mark, metres. Left out, the top of every layer. */
  zeroLevels?: number[];
  /** Parts of the plot the labels must keep out of: the legend. */
  avoid?: Box[];
  /**
   * Height of the highest level where the wet-bulb temperature is 0 °C, metres, when the wet-bulb trace is
   * drawn and has one. Its label is the first to give way where the labels will not all fit: the level stays
   * marked, and with no label of kind `wetbulb` the skew-T gives the height in its legend instead.
   */
  wetBulbZero?: number | null;
}

export function buildAnnotations(
  profile: Profile,
  layers: Layer[],
  geom: Pick<Geometry, 'w' | 'h' | 'xOf' | 'yOf'>,
  { zeroLevels = layers.map((l) => l.top), avoid = [], wetBulbZero = null }: AnnotationOptions = {},
): Annotations {
  const { w, h, xOf, yOf } = geom;
  const drafts: Draft[] = [];
  const crossings: Annotations['crossings'] = [];
  const extremes: Annotations['extremes'] = [];
  const surface = profile.heights[0];
  // The skew-T chooses a pressure range that holds every level, but a temperature can still be off the scale
  // to the left or the right, and a plot in another range can leave the top or the foot of a profile outside.
  // What is out of sight is not labelled, and no line is drawn out to it.
  const inPlot = (x: number, y: number) => x >= 0 && x <= w && y >= 0 && y <= h;

  /** Left of the dewpoint trace (or the temperature trace if that is further left) at a height. */
  const leftOf = (z: number) => {
    const q = levelAt(profile, z);
    return xOf(Math.min(q.t, q.td), q.p) - OFFSET;
  };
  /** Right of the temperature trace and of the 0 °C line at a height. */
  const rightOf = (z: number) => {
    const q = levelAt(profile, z);
    return xOf(Math.max(q.t, 0), q.p) + OFFSET;
  };

  for (const l of layers) {
    const tone: Tone = l.warm ? 'warm' : 'cold';
    const inside = profile.heights.filter((z) => z > l.base && z < l.top);
    const seen = [l.base, ...inside, l.top].map((z) => ({ z, ...levelAt(profile, z) })).filter((q) => yOf(q.p) >= 0 && yOf(q.p) <= h);
    if (seen.length < 2) continue;
    const yBase = yOf(seen[0].p);
    const yTop = yOf(seen[seen.length - 1].p);
    const zMid = (seen[0].z + seen[seen.length - 1].z) / 2;
    const mid = levelAt(profile, zMid);
    // Melting layers bulge to the right of the 0 °C line and are labelled there; refreezing layers are
    // labelled on the left, beyond the dewpoint trace, so that no label covers a handle.
    const name: Draft = {
      kind: 'layer', tone, z: zMid,
      ax: (xOf(mid.t, mid.p) + xOf(0, mid.p)) / 2,
      ay: yOf(mid.p),
      x: l.warm ? Math.max(...seen.map((q) => xOf(q.t, q.p))) + OFFSET : Math.min(...seen.map((q) => xOf(Math.min(q.t, q.td), q.p))) - OFFSET,
      y: yOf(mid.p),
      home: yOf(mid.p),
      rank: yBase - yTop,
      anchor: l.warm ? 'start' : 'end',
      lines: [l.warm ? 'Melting' : 'Refreezing', layerValues(l)],
      leader: false,
    };
    drafts.push(name);

    // The surface has its own label, which serves when the layer's extreme is the surface itself.
    const q = levelAt(profile, l.extremeHeight);
    const ax = xOf(l.extreme, q.p);
    const ay = yOf(q.p);
    if (l.extremeHeight > surface && l.extreme !== 0 && inPlot(ax, ay)) {
      extremes.push({ x: ax, y: ay, warm: l.warm });
      drafts.push({
        kind: 'extreme', tone, z: l.extremeHeight, ax, ay,
        x: l.warm ? ax + OFFSET : leftOf(l.extremeHeight),
        y: ay,
        home: ay,
        rank: yBase - yTop,
        anchor: l.warm ? 'start' : 'end',
        lines: [degrees(l.extreme)],
        leader: false,
      });
      // The temperature stays level with its ring, and the layer's name goes above or below it, to whichever
      // side has more of the layer.
      const reach = 1.5 * LINE_H + GAP;
      if (Math.abs(name.y - ay) < reach) {
        name.y = yBase - ay >= ay - yTop ? ay + reach : ay - reach;
        // Still beside its layer, it needs no line back to it. In a thin layer it is not, and gets one.
        if (name.y >= yTop && name.y <= yBase) name.home = name.y;
      }
    }
  }

  // The height of a 0 °C level is read off at the right-hand edge, beside the height scale, at the end of a
  // guide line from the crossing. That keeps it out of the way of the labels around the trace.
  for (const z of zeroLevels) {
    const at = levelAt(profile, z);
    const cx = xOf(0, at.p);
    const cy = yOf(at.p);
    if (!inPlot(cx, cy)) continue;
    const text = metres(z);
    const start = w - EDGE - textWidth(text) - 3;
    if (start > cx + 12) {
      crossings.push({ x: cx, y: cy, guideTo: start });
      drafts.push({ kind: 'crossing', tone: 'plain', z, ax: start, ay: cy, x: w - EDGE, y: cy, home: cy, anchor: 'end', lines: [text], leader: false });
    } else {
      // Near the top of the plot the 0 °C line has reached the edge, and the height goes to its left.
      crossings.push({ x: cx, y: cy });
      drafts.push({ kind: 'crossing', tone: 'plain', z, ax: cx, ay: cy, x: cx - OFFSET, y: cy, home: cy, anchor: 'end', lines: [text], leader: false });
    }
  }

  const sx = xOf(profile.t[0], profile.p[0]);
  const sy = yOf(profile.p[0]);
  drafts.push({
    kind: 'surface', tone: 'plain', z: surface, ax: sx, ay: sy,
    x: sx + OFFSET, y: sy, home: sy, anchor: 'start', lines: [`Sfc ${degrees(profile.t[0])}`], leader: false,
  });

  // The wet-bulb 0 °C level is on the 0 °C line too, at or below the highest 0 °C level of the temperature,
  // and its height is read off at the edge in the same way. It is named, being the only one of its kind.
  if (wetBulbZero !== null) {
    const at = levelAt(profile, wetBulbZero);
    const cx = xOf(0, at.p);
    const cy = yOf(at.p);
    if (inPlot(cx, cy)) {
      const text = `Wet-bulb ${metres(wetBulbZero)}`;
      const start = w - EDGE - textWidth(text) - 3;
      const label: Omit<Draft, 'ax' | 'x'> = { kind: 'wetbulb', tone: 'wet', z: wetBulbZero, ay: cy, y: cy, home: cy, anchor: 'end', lines: [text], leader: false };
      if (start > cx + 12) {
        crossings.push({ x: cx, y: cy, guideTo: start, wet: true });
        drafts.push({ ...label, ax: start, x: w - EDGE, edge: true });
      } else {
        // No room between the 0 °C line and the edge: it goes beside the traces like the labels of the layers.
        crossings.push({ x: cx, y: cy, wet: true });
        drafts.push({ ...label, ax: cx, x: leftOf(wetBulbZero) });
      }
    }
  }

  const levels = profile.p.map((p, k) => ({ y: yOf(p), right: xOf(profile.t[k], p), left: xOf(Math.min(profile.t[k], profile.td[k]), p) }));
  /** Hold a label inside the plot from side to side. */
  const holdIn = (d: Draft) => {
    const wd = labelWidth(d);
    d.x = d.anchor === 'start' ? Math.min(Math.max(d.x, EDGE), Math.max(EDGE, w - EDGE - wd)) : Math.max(Math.min(d.x, w - EDGE), Math.min(w - EDGE, EDGE + wd));
  };

  /** Put a set of labels in their places, and say which of them still clash with something. */
  const place = (set: Draft[]) => {
    // A label that would leave the plot goes to the other side of the traces, and failing that is held inside.
    for (const d of set) {
      const wd = labelWidth(d);
      if (!atEdge(d) && d.anchor === 'start' && d.x + wd > w - EDGE) {
        const x = leftOf(d.z);
        if (x - wd >= EDGE && x <= w - EDGE) {
          d.x = x;
          d.anchor = 'end';
        }
      } else if (!atEdge(d) && d.anchor === 'end' && d.x - wd < EDGE) {
        const x = rightOf(d.z);
        if (x + wd <= w - EDGE && x >= EDGE) {
          d.x = x;
          d.anchor = 'start';
        }
      }
      holdIn(d);
    }
    // The heights at the edge stay on their guide lines; the labels around the trace make room for them.
    const edge = set.filter(atEdge);
    const beside = set.filter((d) => !edge.includes(d));
    spread(edge, h, avoid);
    const fixed = [...avoid, ...edge.map(labelBox)];
    // A label that was moved up or down is now beside other levels, and steps out to clear their handles
    // too; that can put it in the way of another, so the two steps take turns until they agree.
    for (let turn = 0; turn < 4; turn++) {
      spread(beside, h, fixed);
      let moved = false;
      for (const d of beside) {
        const b = labelBox(d);
        const near = levels.filter((q) => q.y > b.y0 - 5 && q.y < b.y1 + 5);
        const before = d.x;
        if (d.anchor === 'start') d.x = Math.max(d.x, ...near.map((q) => q.right + OFFSET));
        else d.x = Math.min(d.x, ...near.map((q) => q.left - OFFSET));
        holdIn(d);
        if (Math.abs(d.x - before) > 0.5) moved = true;
      }
      if (!moved) break;
      if (turn === 3) spread(beside, h, fixed);
    }
    return clashes(set, avoid, w, h);
  };

  // If the labels will not all fit, as with three or four layers in a short window, the temperatures of the
  // thinnest layers give way one at a time: their rings stay, and the value is still on the handle. If that
  // is not enough, which takes five layers, the thinnest layers keep their values and lose the word in front,
  // which the colour still says. No layer, height or surface temperature is ever left out. Before any of
  // that the height of the wet-bulb 0 °C level gives way, which the legend can say instead, so that drawing
  // the wet-bulb trace takes nothing else off the plot.
  let kept = drafts;
  let placed: Draft[];
  for (;;) {
    placed = kept.map((d) => ({ ...d }));
    const bad = place(placed);
    if (!bad.size) break;
    if (kept.some((d) => d.kind === 'wetbulb')) {
      kept = kept.filter((d) => d.kind !== 'wetbulb');
      // Its mark stays, with no guide line leading to a height that is not there.
      for (const c of crossings) if (c.wet) delete c.guideTo;
      continue;
    }
    const pairs = kept.map((d, k) => ({ d, at: placed[k] }));
    const badBoxes = [...bad].map(labelBox);
    const beside = (b: Box) => badBoxes.some((o) => abreast(b, o));
    /** The thinnest layer's label of a kind, from those in a clash if any are, else beside one, else any. */
    const thinnest = (spare: typeof pairs) => {
      const pool = [spare.filter(({ at }) => bad.has(at)), spare.filter(({ at }) => beside(labelBox(at))), spare].find((c) => c.length);
      return pool?.reduce((a, b) => (b.d.rank! < a.d.rank! ? b : a)).d;
    };
    const temperature = thinnest(pairs.filter(({ d }) => d.kind === 'extreme'));
    const name = temperature ? undefined : thinnest(pairs.filter(({ d }) => d.kind === 'layer' && d.lines.length > 1));
    if (temperature) kept = kept.filter((d) => d !== temperature);
    else if (name) kept = kept.map((d) => (d === name ? { ...d, lines: [d.lines[1]] } : d));
    else break;
  }

  const labels = placed.map(({ z: _z, home, rank: _rank, edge, ...d }) => {
    const b = labelBox(d);
    const dx = d.ax < b.x0 ? b.x0 - d.ax : d.ax > b.x1 ? d.ax - b.x1 : 0;
    // A height at the edge sits on its guide line, so the least move shows.
    const moved = Math.abs(d.y - home) > (atEdge({ kind: d.kind, edge }) ? 0.5 : 5);
    return { ...d, leader: inPlot(d.ax, d.ay) && (moved || dx > 26) };
  });
  return { labels, crossings, extremes };
}

const half = (l: Label) => labelHeight(l) / 2;
/** Whether two boxes are beside each other closely enough that one must be above the other. */
const abreast = (a: Box, b: Box) => a.x0 < b.x1 + 2 && b.x0 < a.x1 + 2;

/**
 * Move labels up or down until none overlaps another or one of the `fixed` boxes, keeping them inside the
 * plot. When there is not room for that, some are left overlapping: `clashes` finds them.
 */
function spread(labels: Draft[], h: number, fixed: Box[]) {
  // In the order of what they describe, so a stack of displaced labels still reads from the top down.
  const order = [...labels].sort((a, b) => a.ay - b.ay || a.y - b.y);
  const reach = (a: Label, b: Label) => half(a) + half(b) + GAP;
  const top = (l: Label) => EDGE + half(l);
  const foot = (l: Label) => h - EDGE - half(l);
  /** The fixed boxes a label would touch with its middle at y. */
  const blocks = (l: Draft, y: number) => {
    const b = labelBox({ ...l, y });
    return fixed.filter((f) => abreast(b, f) && b.y0 < f.y1 + GAP - 1e-6 && b.y1 > f.y0 - GAP + 1e-6);
  };
  // Downwards: each label clears the ones above it, and any fixed box it lands on.
  for (let i = 0; i < order.length; i++) {
    const l = order[i];
    const above = order.slice(0, i).filter((o) => abreast(labelBox(l), labelBox(o)));
    l.y = Math.max(l.y, top(l));
    for (let n = 0; n < 12; n++) {
      const start = l.y;
      for (const o of above) l.y = Math.max(l.y, o.y + reach(l, o));
      for (const f of blocks(l, l.y)) {
        // Past the box on the side nearer to what this label is about, if there is room there.
        const up = f.y0 - GAP - half(l);
        const free = up >= top(l) && above.every((o) => up >= o.y + reach(l, o)) && !blocks(l, up).length;
        l.y = l.ay < (f.y0 + f.y1) / 2 && free ? up : f.y1 + GAP + half(l);
      }
      if (l.y === start) break;
    }
  }
  // Upwards: whatever ran past the foot comes back, pushing the ones above it.
  for (let i = order.length - 1; i >= 0; i--) {
    const l = order[i];
    const below = order.slice(i + 1).filter((o) => abreast(labelBox(l), labelBox(o)));
    l.y = Math.min(l.y, foot(l));
    for (let n = 0; n < 12; n++) {
      const start = l.y;
      for (const o of below) l.y = Math.min(l.y, o.y - reach(l, o));
      for (const f of blocks(l, l.y)) l.y = Math.min(l.y, f.y0 - GAP - half(l));
      if (l.y === start) break;
    }
  }
  // Never off the top, whatever that costs: a label that is cut off cannot be read at all.
  for (const l of order) l.y = Math.min(Math.max(l.y, top(l)), foot(l));
}

/** The labels that are outside the plot, on top of another label or on top of one of the `avoid` boxes. */
function clashes(labels: Draft[], avoid: Box[], w: number, h: number): Set<Draft> {
  const bad = new Set<Draft>();
  const over = (a: Box, b: Box) => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;
  const boxes = labels.map(labelBox);
  boxes.forEach((b, i) => {
    if (b.x0 < -0.01 || b.x1 > w + 0.01 || b.y0 < -0.01 || b.y1 > h + 0.01 || avoid.some((a) => over(a, b))) bad.add(labels[i]);
    for (let j = i + 1; j < boxes.length; j++) {
      if (over(b, boxes[j])) {
        bad.add(labels[i]);
        bad.add(labels[j]);
      }
    }
  });
  return bad;
}
