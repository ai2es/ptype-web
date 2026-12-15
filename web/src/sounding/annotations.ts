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

export interface Annotations {
  labels: Label[];
  /** Where the temperature trace meets 0 °C, and (`wet`) where the wet-bulb trace last does. */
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

export const labelWidth = (l: Pick<Label, 'lines'>) => Math.max(...l.lines.map(textWidth));
const labelHeight = (l: Pick<Label, 'lines'>) => l.lines.length * LINE_H;

/** The rectangle a label covers. */
export function labelBox(l: Label) {
  const wd = labelWidth(l);
  const ht = labelHeight(l);
  const x0 = l.anchor === 'start' ? l.x : l.x - wd;
  return { x0, x1: x0 + wd, y0: l.y - ht / 2, y1: l.y + ht / 2 };
}

interface Draft extends Label {
  /** Height of the label's point, metres, used to find the traces beside it. */
  z: number;
  /** A height at the right-hand edge, on its guide line, which the labels around the trace make room for. */
  edge?: boolean;
}

type PlotGeometry = Pick<Geometry, 'w' | 'h' | 'xOf' | 'yOf'>;

/**
 * `wetBulbZero`: height of the highest level where the wet-bulb temperature is 0 °C, metres above ground, when
 * the wet-bulb trace is drawn and has one. Its label is the one thing here the plot can do without: where the
 * plot is too full for it to fit, the level is still marked, the other labels stay where they are without
 * it, and no label is of kind `wetbulb`, which tells the skew-T to give the height in its legend instead.
 */
export function buildAnnotations(profile: Profile, layers: Layer[], geom: PlotGeometry, wetBulbZero: number | null = null): Annotations {
  const all = layout(profile, layers, geom, wetBulbZero);
  if (wetBulbZero === null || tidy(all.labels, geom)) return all;
  const rest = layout(profile, layers, geom, null);
  return { ...rest, crossings: [...rest.crossings, ...all.crossings.filter((c) => c.wet).map(({ x, y }) => ({ x, y, wet: true }))] };
}

/** True when every label is inside the plot and none covers another. */
function tidy(labels: Label[], { w, h }: Pick<Geometry, 'w' | 'h'>): boolean {
  const boxes = labels.map(labelBox);
  return boxes.every(
    (a, i) => a.x0 >= 0 && a.x1 <= w && a.y0 >= 0 && a.y1 <= h
      && boxes.every((b, j) => j <= i || a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0),
  );
}

function layout(profile: Profile, layers: Layer[], geom: PlotGeometry, wetBulbZero: number | null): Annotations {
  const { w, h, xOf, yOf } = geom;
  const drafts: Draft[] = [];
  const crossings: Annotations['crossings'] = [];
  const extremes: Annotations['extremes'] = [];
  const surface = profile.heights[0];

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
    const pts = [l.base, ...inside, l.top].map((z) => levelAt(profile, z));
    const zMid = (l.base + l.top) / 2;
    const mid = levelAt(profile, zMid);
    // Melting layers bulge to the right of the 0 °C line and are labelled there; refreezing layers are
    // labelled on the left, beyond the dewpoint trace, so that no label covers a handle.
    const name: Draft = {
      kind: 'layer', tone, z: zMid,
      ax: (xOf(mid.t, mid.p) + xOf(0, mid.p)) / 2,
      ay: yOf(mid.p),
      x: l.warm ? Math.max(...pts.map((q) => xOf(q.t, q.p))) + OFFSET : Math.min(...pts.map((q) => xOf(Math.min(q.t, q.td), q.p))) - OFFSET,
      y: yOf(mid.p),
      anchor: l.warm ? 'start' : 'end',
      lines: [l.warm ? 'Melting' : 'Refreezing', layerValues(l)],
      leader: false,
    };
    drafts.push(name);

    // The surface has its own label, which serves when the layer's extreme is the surface itself.
    if (l.extremeHeight > surface && l.extreme !== 0) {
      const q = levelAt(profile, l.extremeHeight);
      const ax = xOf(l.extreme, q.p);
      const ay = yOf(q.p);
      extremes.push({ x: ax, y: ay, warm: l.warm });
      drafts.push({
        kind: 'extreme', tone, z: l.extremeHeight, ax, ay,
        x: l.warm ? ax + OFFSET : leftOf(l.extremeHeight),
        y: ay,
        anchor: l.warm ? 'start' : 'end',
        lines: [degrees(l.extreme)],
        leader: false,
      });
      // The temperature stays level with its ring, and the layer's name goes above or below it, to whichever
      // side has more of the layer.
      const reach = 1.5 * LINE_H + GAP;
      if (Math.abs(name.y - ay) < reach) {
        const below = yOf(pts[0].p) - ay;
        const above = ay - yOf(pts[pts.length - 1].p);
        name.y = below >= above ? ay + reach : ay - reach;
      }
    }

    // The height of a 0 °C level is read off at the right-hand edge, beside the height scale, at the end of a
    // guide line from the crossing. That keeps it out of the way of the labels around the trace.
    const top = levelAt(profile, l.top);
    const cx = xOf(0, top.p);
    const cy = yOf(top.p);
    const text = metres(l.top);
    const start = w - EDGE - textWidth(text) - 3;
    if (start > cx + 12) {
      crossings.push({ x: cx, y: cy, guideTo: start });
      drafts.push({ kind: 'crossing', tone: 'plain', z: l.top, ax: start, ay: cy, x: w - EDGE, y: cy, anchor: 'end', lines: [text], leader: false, edge: true });
    } else {
      // Near the top of the plot the 0 °C line has reached the edge, and the height goes to its left.
      crossings.push({ x: cx, y: cy });
      drafts.push({ kind: 'crossing', tone: 'plain', z: l.top, ax: cx, ay: cy, x: cx - OFFSET, y: cy, anchor: 'end', lines: [text], leader: false, edge: true });
    }
  }

  const sx = xOf(profile.t[0], profile.p[0]);
  const sy = yOf(profile.p[0]);
  drafts.push({
    kind: 'surface', tone: 'plain', z: surface, ax: sx, ay: sy,
    x: sx + OFFSET, y: sy, anchor: 'start', lines: [`Sfc ${degrees(profile.t[0])}`], leader: false,
  });

  // The wet-bulb 0 °C level is on the 0 °C line too, at or below the highest 0 °C level of the temperature,
  // and its height is read off at the edge in the same way. It is named, being the only one of its kind.
  if (wetBulbZero !== null) {
    const q = levelAt(profile, wetBulbZero);
    const cx = xOf(0, q.p);
    const cy = yOf(q.p);
    const text = `Wet-bulb ${metres(wetBulbZero)}`;
    const start = w - EDGE - textWidth(text) - 3;
    const label: Omit<Draft, 'ax' | 'ay' | 'x'> = { kind: 'wetbulb', tone: 'wet', z: wetBulbZero, y: cy, anchor: 'end', lines: [text], leader: false };
    if (start > cx + 12) {
      crossings.push({ x: cx, y: cy, guideTo: start, wet: true });
      drafts.push({ ...label, ax: start, ay: cy, x: w - EDGE, edge: true });
    } else {
      // No room between the 0 °C line and the edge: it goes beside the traces like the labels of the layers.
      crossings.push({ x: cx, y: cy, wet: true });
      drafts.push({ ...label, ax: cx, ay: cy, x: leftOf(wetBulbZero) });
    }
  }

  // A label that would leave the plot goes to the other side of the traces, and failing that is held inside.
  for (const d of drafts) {
    if (d.edge) continue;
    const wd = labelWidth(d);
    if (d.anchor === 'start' && d.x + wd > w - EDGE) {
      const x = leftOf(d.z);
      if (x - wd >= EDGE) {
        d.x = x;
        d.anchor = 'end';
      } else d.x = Math.max(EDGE, w - EDGE - wd);
    } else if (d.anchor === 'end' && d.x - wd < EDGE) {
      const x = rightOf(d.z);
      if (x + wd <= w - EDGE) {
        d.x = x;
        d.anchor = 'start';
      } else d.x = Math.min(w - EDGE, EDGE + wd);
    }
  }

  // Where each label was meant to go: one that ends up elsewhere gets a line back to its point.
  const home = drafts.map((d) => d.y);
  // The heights at the edge stay on their guide lines; the labels around the trace make room for them.
  const edge = drafts.filter((d) => d.edge);
  const beside = drafts.filter((d) => !d.edge);
  spread(edge, h, []);
  spread(beside, h, edge);
  // A label that was moved up or down is now beside other levels, and steps out to clear their handles too.
  const levels = profile.p.map((p, k) => ({ y: yOf(p), right: xOf(profile.t[k], p), left: xOf(Math.min(profile.t[k], profile.td[k]), p) }));
  for (const d of beside) {
    const b = labelBox(d);
    const near = levels.filter((q) => q.y > b.y0 - 5 && q.y < b.y1 + 5);
    const wd = labelWidth(d);
    if (d.anchor === 'start') d.x = Math.min(Math.max(d.x, ...near.map((q) => q.right + OFFSET)), Math.max(d.x, w - EDGE - wd));
    else d.x = Math.max(Math.min(d.x, ...near.map((q) => q.left - OFFSET)), Math.min(d.x, EDGE + wd));
  }
  spread(beside, h, edge);

  const labels = drafts.map(({ z: _z, edge: _edge, ...d }, k) => {
    const b = labelBox(d);
    const dx = d.ax < b.x0 ? b.x0 - d.ax : d.ax > b.x1 ? d.ax - b.x1 : 0;
    return { ...d, leader: Math.abs(d.y - home[k]) > 5 || dx > 26 };
  });
  return { labels, crossings, extremes };
}

/**
 * Move labels up or down until none overlaps another or one of the `fixed` labels, keeping them inside the
 * plot.
 */
function spread(labels: Label[], h: number, fixed: Label[]) {
  // In the order of what they describe, so a stack of displaced labels still reads from the top down.
  const order = [...labels].sort((a, b) => a.ay - b.ay || a.y - b.y);
  const overlapX = (a: Label, b: Label) => {
    const p = labelBox(a);
    const q = labelBox(b);
    return p.x0 < q.x1 + 2 && q.x0 < p.x1 + 2;
  };
  const half = (l: Label) => labelHeight(l) / 2;
  const reach = (a: Label, b: Label) => half(a) + half(b) + GAP;
  const hits = (a: Label, b: Label) => overlapX(a, b) && Math.abs(a.y - b.y) < reach(a, b) - 1e-6;
  // Downwards: each label clears the ones above it, and any fixed label it lands on.
  for (let i = 0; i < order.length; i++) {
    const l = order[i];
    l.y = Math.max(l.y, EDGE + half(l));
    for (let j = 0; j < i; j++) {
      if (overlapX(l, order[j])) l.y = Math.max(l.y, order[j].y + reach(l, order[j]));
    }
    for (const f of [...fixed].sort((a, b) => a.y - b.y)) {
      if (!hits(l, f)) continue;
      // Past the fixed label on the side nearer to what this label is about.
      const up = f.y - reach(l, f);
      const clear = order.slice(0, i).every((o) => !overlapX(l, o) || up - o.y >= reach(l, o));
      l.y = l.ay < f.y && clear && up >= EDGE + half(l) ? up : f.y + reach(l, f);
    }
  }
  // Upwards: whatever ran past the bottom comes back, pushing the ones above it.
  for (let i = order.length - 1; i >= 0; i--) {
    const l = order[i];
    l.y = Math.min(l.y, h - EDGE - half(l));
    for (let j = i + 1; j < order.length; j++) {
      if (overlapX(l, order[j])) l.y = Math.min(l.y, order[j].y - reach(l, order[j]));
    }
    for (const f of [...fixed].sort((a, b) => b.y - a.y)) {
      if (hits(l, f)) l.y = f.y - reach(l, f);
    }
  }
}
