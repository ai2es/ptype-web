/** Where temperature and pressure fall on the skew-T. */

export const M = { top: 10, right: 54, bottom: 26, left: 40 };
/** The pressure range over low ground: a sounding from near sea level to 5 km above it fits inside. */
export const P_BASE = 1050;
export const P_TOP = 450;
export const T_MIN = -30;
export const T_MAX = 40;
/** Isotherms lean at 55° from the horizontal when the plot is wide enough for that. */
const MAX_SKEW = 1 / Math.tan((55 * Math.PI) / 180);
/**
 * The 0 °C isotherm must stay inside the plot all the way up, so the melting and refreezing layers can be read
 * to 5 km. It starts 43% of the way across (0 °C between -30 and 40) and may use this much more of the width
 * by the top. In a tall, narrow panel that means leaning the isotherms less than 55°. The lean is set in
 * pixels from the bottom of the plot, so this holds for any pressure range.
 */
const ZERO_LINE_REACH = 0.5;

/** The pressures at the bottom and the top of the plot, hPa. */
export interface PressureRange {
  base: number;
  top: number;
}
export const DEFAULT_RANGE: PressureRange = { base: P_BASE, top: P_TOP };

/**
 * Clear space between the end levels of a profile and the frame, as a ratio of pressure. There is more above,
 * where the wind barb beside the highest level stands up to 27 px over it.
 */
const ROOM_ABOVE = 1.04;
const ROOM_BELOW = 1.015;
/**
 * The range moves in steps, of 1 to 3% of the pressure at either end, so that it does not creep from one
 * forecast hour to the next as the pressure at a point changes by a few hPa.
 */
const TOP_STEP = 5;
const BASE_STEP = 25;
/** How far the range slides up over high ground, for each hPa by which the profile passes the usual top. */
const SLIDE = 2;

/**
 * The pressure range that shows every level of a profile. Over low ground this is 1050 to 450 hPa. Over high
 * ground 5 km above the surface is above 450 hPa, and under a strong high the surface is below 1050 hPa; then
 * the range slides to hold the profile, keeping its span, so the plot keeps its scale. A profile too deep for
 * that span gets a wider one.
 *
 * Over high ground it slides twice as far as it must, until the surface is at the bottom of the plot. A
 * profile from the high Rockies then sits where one from sea level does, with the spare room above it, where
 * the legend and the highest wind barb are; and the range changes little by little as the ground rises, so a
 * point between the two does not flip from one range to another as its pressure changes.
 *
 * It depends on pressure alone, which no edit changes, so the plot stays still while a sounding is edited.
 */
export function pressureRange(p: readonly number[]): PressureRange {
  const ps = p.filter((v) => Number.isFinite(v) && v > 0);
  if (!ps.length) return DEFAULT_RANGE;
  const span = P_BASE / P_TOP;
  /** The highest top, and the lowest base, that hold the profile. */
  const above = Math.max(TOP_STEP, Math.floor(Math.min(...ps) / ROOM_ABOVE / TOP_STEP) * TOP_STEP);
  const below = Math.ceil((Math.max(...ps) * ROOM_BELOW) / BASE_STEP) * BASE_STEP;
  if (above < P_TOP) {
    const top = P_TOP - SLIDE * (P_TOP - above);
    if (top * span >= below) return { top, base: top * span };
  } else if (below <= P_BASE) return DEFAULT_RANGE;
  // The surface at the bottom, and the top where the span puts it, or higher if the profile needs that.
  return { top: Math.min(above, below / span), base: below };
}

/** Plot geometry for an SVG of W × H pixels; the diagram is drawn at the size of its container. */
export function geometry(W: number, H: number, range: PressureRange = DEFAULT_RANGE) {
  const w = Math.max(W - M.left - M.right, 60);
  const h = Math.max(H - M.top - M.bottom, 60);
  const { base: pBase, top: pTop } = range;
  const yOf = (p: number) => (h * Math.log(p / pTop)) / Math.log(pBase / pTop);
  const skew = Math.min(MAX_SKEW, (ZERO_LINE_REACH * w) / h);
  const xOf = (t: number, p: number) => ((t - T_MIN) / (T_MAX - T_MIN)) * w + (h - yOf(p)) * skew;
  return { W, H, w, h, pBase, pTop, yOf, xOf, degPerPx: (T_MAX - T_MIN) / w };
}
export type Geometry = ReturnType<typeof geometry>;

/** Pressure levels that may get a line and a label, hPa. */
const ISOBARS = [1050, 1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100];
/** A label this close to the top of the plot would run into the axis title above it, px. */
const ISOBAR_CLEAR = 8;

/** The isobars to draw: the levels inside the plot, from the bottom up. */
export function isobarsIn({ pBase, pTop, yOf }: Pick<Geometry, 'pBase' | 'pTop' | 'yOf'>): number[] {
  return ISOBARS.filter((p) => p < pBase && p > pTop && yOf(p) >= ISOBAR_CLEAR);
}

/**
 * Potential temperatures of the dry adiabats, K. 250 to 330 K cross the plot over low ground; a range that
 * reaches higher gets warmer ones, to the same temperature at its top.
 */
export function adiabatsIn({ pTop }: Pick<Geometry, 'pTop'>): number[] {
  const warmest = 330 * Math.max(1, P_TOP / pTop) ** 0.2857;
  const thetas = [];
  for (let theta = 250; theta <= warmest + 1e-6; theta += 10) thetas.push(theta);
  return thetas;
}
