/**
 * Melting/refreezing layer statistics for a temperature profile.
 * Port of calc_sounding_stats in backend/app.py.
 */

export interface SoundingStats {
  /** Refreezing energy, J/kg (magnitude of the negative areas). */
  coldArea: number;
  /** Melting energy, J/kg. */
  warmArea: number;
  coldThickness: number;
  warmThickness: number;
  minCold: number;
  maxWarm: number;
  highestCrossing: number;
  lowestCrossing: number;
  surfaceTemp: number;
}

const FREEZING_K = 273.15;
const GRAVITY = 9.81;

/** Insert an exact 0 degC point wherever the profile changes sign. */
export function addZeroCrossings(profile: number[], heights: number[]) {
  const p: number[] = [];
  const h: number[] = [];
  for (let k = 0; k < profile.length; k++) {
    p.push(profile[k]);
    h.push(heights[k]);
    if (k < profile.length - 1 && Math.sign(profile[k]) !== Math.sign(profile[k + 1])) {
      const a = profile[k];
      const b = profile[k + 1];
      // Linear interpolation of height at T = 0 (matches np.interp, including its clamping).
      const frac = a === b ? 0 : Math.min(1, Math.max(0, (0 - a) / (b - a)));
      p.push(0);
      h.push(heights[k] + frac * (heights[k + 1] - heights[k]));
    }
  }
  return { profile: p, heights: h };
}

function trapezoid(y: number[], x: number[], lo: number, hi: number): number {
  let s = 0;
  for (let k = lo; k < hi; k++) s += 0.5 * (y[k] + y[k + 1]) * (x[k + 1] - x[k]);
  return s;
}

/** One melting or refreezing layer: the air between two 0 degC levels, or between the ground and the first. */
export interface Layer {
  /** True for a melting layer (above 0 degC), false for a refreezing one. */
  warm: boolean;
  /** Bottom and top of the layer, metres above ground. */
  base: number;
  top: number;
  depth: number;
  /** Melting or refreezing energy, J/kg, as a positive number. */
  energy: number;
  /** Warmest temperature of a melting layer, coldest of a refreezing one, deg C, and its height. */
  extreme: number;
  extremeHeight: number;
}

/** The profile with its 0 degC points added, and every layer below the highest of them (empty ones too). */
function splitLayers(tempC: number[], heightsM: number[]) {
  const { profile, heights } = addZeroCrossings(tempC, heightsM);
  const energy = profile.map((t) => (GRAVITY * t) / FREEZING_K);
  const layers: Layer[] = [];
  let low = 0;
  for (let k = 0; k < profile.length; k++) {
    if (profile[k] !== 0) continue;
    const e = trapezoid(energy, heights, low, k);
    const warm = e > 0;
    let at = low;
    for (let j = low; j <= k; j++) if (warm ? profile[j] > profile[at] : profile[j] < profile[at]) at = j;
    layers.push({
      warm, base: heights[low], top: heights[k], depth: heights[k] - heights[low],
      energy: Math.abs(e), extreme: profile[at], extremeHeight: heights[at],
    });
    low = k;
  }
  return { profile, heights, layers, upper: low + 1 };
}

/** A stretch that stays at exactly 0 degC: it neither melts nor refreezes anything. */
const flat = (l: Layer) => l.energy === 0 && l.extreme === 0;

/**
 * The melting and refreezing layers below the highest 0 degC level, lowest first. Their energies add up to the
 * totals of soundingStats. So do their depths, unless part of the profile is at exactly 0 degC: soundingStats
 * counts that as refreezing depth, as the backend did, and it is left out here.
 */
export function soundingLayers(tempC: number[], heightsM: number[]): Layer[] {
  // A level at exactly 0 degC makes layers of no depth, which have nothing to show.
  return splitLayers(tempC, heightsM).layers.filter((l) => l.depth > 0 && !flat(l));
}

/**
 * Heights of the 0 degC levels below and including the highest, lowest first. A stretch that stays at exactly
 * 0 degC gives its bottom and its top, not every level inside it.
 */
export function zeroLevels(tempC: number[], heightsM: number[]): number[] {
  const layers = splitLayers(tempC, heightsM).layers.filter((l) => l.depth > 0);
  const out: number[] = [];
  layers.forEach((l, k) => {
    const next = layers[k + 1];
    if (!(flat(l) && next && flat(next)) && out[out.length - 1] !== l.top) out.push(l.top);
  });
  return out;
}

export function soundingStats(tempC: number[], heightsM: number[]): SoundingStats {
  const surfaceTemp = tempC[0];
  const { profile, heights, layers, upper } = splitLayers(tempC, heightsM);
  if (layers.length === 0) {
    return {
      coldArea: 0, warmArea: 0, coldThickness: 0, warmThickness: 0,
      minCold: NaN, maxWarm: NaN, highestCrossing: NaN, lowestCrossing: NaN, surfaceTemp,
    };
  }
  const below = profile.slice(0, upper);
  let cold = 0, warm = 0, coldThickness = 0, warmThickness = 0;
  for (const l of layers) {
    if (l.warm) {
      warm += l.energy;
      warmThickness += l.depth;
    } else {
      cold += l.energy;
      coldThickness += l.depth;
    }
  }
  return {
    coldArea: Math.trunc(cold),
    warmArea: Math.trunc(warm),
    coldThickness: Math.trunc(coldThickness),
    warmThickness: Math.trunc(warmThickness),
    minCold: Math.min(...below),
    maxWarm: Math.max(...below),
    highestCrossing: heights[upper - 1],
    lowestCrossing: layers[0].top,
    surfaceTemp,
  };
}
