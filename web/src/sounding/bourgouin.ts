/**
 * The revised Bourgouin precipitation-type method (Birk, Lenning, Donofrio and Friedlein 2021, "A revised
 * Bourgouin precipitation-type algorithm", Weather and Forecasting 36, 425-438) for one sounding.
 *
 * A port of `revised_bourgouin` in ptype-physical (ptype/hrrr_fast/bourgouin.py), which makes the map's
 * "Revised Bourgouin" layer (BOURG_*), so an unedited sounding gives the type the map shows at its cell. The
 * readings of the paper made there are kept here; that file lists them. In short:
 *
 * - Energies are Eq. 1 on the wet-bulb profile, g Tw / 273.15 integrated over height, split exactly at each
 *   0 °C crossing, and given as positive numbers.
 * - ProbIce comes from the coldest temperature in the highest layer more than 1 km deep with RH over ice
 *   above 75 %, unless a layer more than 1500 m deep with RH over ice below 75 % lies anywhere beneath it.
 * - The four probabilities (Appendix a-c) are independent, 0 to 100 %, and need not add up to 100 %.
 */
import type { PtypeClass } from '../data/ptype';

const KELVIN = 273.15;
const GRAVITY = 9.81;
const RH_ICE_SATURATED = 0.75;
const GENERATION_LAYER_DEPTH = 1000;
const DRY_LAYER_DEPTH = 1500;
const FZRA_RAMP_ME = 5;

// MetPy 1.7's saturation vapour pressure (integrated Clausius-Clapeyron with a latent heat that varies with
// temperature), as ptype-physical uses for RH over ice. Constants from ptype/hrrr_fast/columns.py.
const RV = 461.52311572606084;
const CP_V = 1860.078011865639;
const CP_L = 4219.400000000001;
const CP_I = 2090.0;
const LV = 2500840.0;
const LS = 2834540.0;
const T0 = 273.16;
const ES_0 = 611.2;

function satVapPresMetpy(tK: number, latent0: number, cp: number): number {
  const latent = latent0 - (cp - CP_V) * (tK - T0);
  const power = (cp - CP_V) / RV;
  return ES_0 * Math.pow(T0 / tK, power) * Math.exp((latent0 / T0 - latent / tK) / RV);
}
/** Saturation vapour pressure over liquid water and over ice, Pa, from temperature in kelvin. */
export const esLiquid = (tK: number) => satVapPresMetpy(tK, LV, CP_L);
export const esIce = (tK: number) => satVapPresMetpy(tK, LS, CP_I);

/** Order of `probs`, as in ptype-physical and the network. */
export const BOURGOUIN_TYPES: PtypeClass[] = ['rain', 'snow', 'icep', 'frzr'];

export interface BourgouinResult {
  /** Probabilities 0 to 1 in the order rain, snow, ice pellets, freezing rain; independent of one another. */
  probs: [number, number, number, number];
  /** The most likely type (ties to the later in BOURGOUIN_TYPES), or null when all four are 0. */
  best: PtypeClass | null;
  /** Probability of ice in the cloud, percent. */
  probIce: number;
  /** All wet-bulb melting energy in the column, J/kg. */
  meAll: number;
  /** Wet-bulb refreezing energy beneath the warm layers aloft (0 when there is none aloft), J/kg. */
  reFz: number;
  /** Melting energy above the near-surface cold layer, and that layer's refreezing energy, J/kg. */
  mePl: number;
  rePl: number;
  /** Height of the top of the generation layer used for ProbIce, metres, or null if there is none. */
  generationTop: number | null;
}

function probIce(t: number[], td: number[], z: number[]): { probIce: number; top: number | null } {
  const n = t.length;
  const rh = t.map((tc, k) => esLiquid(td[k] + KELVIN) / esIce(tc + KELVIN));
  const sat = rh.map((r) => r > RH_ICE_SATURATED);
  const dry = rh.map((r) => r < RH_ICE_SATURATED);
  // The lowest deep dry layer: any generation layer above it is taken to sublimate away.
  let lowDryBottom = n;
  for (let k = 0; k < n; k++) {
    if (!dry[k]) continue;
    const s = k;
    while (k + 1 < n && dry[k + 1]) k++;
    if (z[k] - z[s] > DRY_LAYER_DEPTH) {
      lowDryBottom = s;
      break;
    }
  }
  // The highest generation layer below it.
  let bottom = -1;
  let top = -1;
  for (let k = 0; k < n; k++) {
    if (!sat[k]) continue;
    const s = k;
    while (k + 1 < n && sat[k + 1]) k++;
    if (z[k] - z[s] > GENERATION_LAYER_DEPTH && k < lowDryBottom) {
      bottom = s;
      top = k;
    }
  }
  if (bottom < 0) return { probIce: 0, top: null };
  let tmin = Infinity;
  for (let k = bottom; k <= top; k++) tmin = Math.min(tmin, t[k]);
  const p = tmin <= -15 ? 100 : tmin < -7 ? -0.065 * tmin ** 4 - 3.1544 * tmin ** 3 - 56.414 * tmin ** 2 - 449.6 * tmin - 1308 : 0;
  return { probIce: p, top: z[top] };
}

/** The wet-bulb profile as alternating melting and freezing layers, lowest first, with each layer's |energy|. */
export function wetBulbLayers(tw: number[], z: number[]): { warm: boolean; energy: number }[] {
  const layers: { warm: boolean; energy: number }[] = [];
  const add = (warm: boolean, length: number, e: number) => {
    if (length <= 0) return;
    const last = layers[layers.length - 1];
    if (last && last.warm === warm) last.energy += Math.abs(e);
    else layers.push({ warm, energy: Math.abs(e) });
  };
  for (let i = 0; i < tw.length - 1; i++) {
    const a = tw[i];
    const b = tw[i + 1];
    const z0 = z[i];
    const z1 = z[i + 1];
    const wa = a > 0;
    const wb = b > 0;
    if (wa === wb) {
      add(wa, z1 - z0, (GRAVITY * 0.5 * (a + b) * (z1 - z0)) / KELVIN);
    } else {
      const zc = z0 - (a * (z1 - z0)) / (b - a);
      add(wa, zc - z0, (GRAVITY * 0.5 * a * (zc - z0)) / KELVIN);
      add(wb, z1 - zc, (GRAVITY * 0.5 * b * (z1 - zc)) / KELVIN);
    }
  }
  return layers;
}

const clip100 = (x: number) => Math.min(Math.max(x, 0), 100);

/**
 * Revised Bourgouin probabilities for a sounding: temperature and dewpoint (over water) and wet-bulb
 * temperature, deg C, at heights above ground, metres, surface first. The method uses the wet-bulb; the
 * skew-T passes the temperature in its place when the wet-bulb is hidden, for the dry-bulb version.
 */
export function revisedBourgouin(profile: { t: number[]; td: number[]; heights: number[] }, tw: number[]): BourgouinResult {
  const { t, td, heights: z } = profile;
  const ice = probIce(t, td, z);
  const layers = wetBulbLayers(tw, z);

  let meAll = 0;
  let highestWarmAloft = -1;
  layers.forEach((l, i) => {
    if (!l.warm) return;
    meAll += l.energy;
    if (i >= 1) highestWarmAloft = i;
  });
  let reFz = 0;
  let mePl = 0;
  let rePl = 0;
  if (highestWarmAloft >= 1) {
    let nearSfcCold = -1;
    for (let i = 0; i < highestWarmAloft; i++) {
      if (layers[i].warm) continue;
      reFz += layers[i].energy;
      if (nearSfcCold < 0) nearSfcCold = i;
    }
    if (nearSfcCold >= 0) {
      rePl = layers[nearSfcCold].energy;
      for (let i = nearSfcCold + 1; i < layers.length; i++) if (layers[i].warm) mePl += layers[i].energy;
    }
  }

  const pi = ice.probIce;
  // a. Snow
  const sn = clip100((pi / 100) * clip100(1540 * Math.exp(-0.29 * meAll)));
  // b. Ice pellets, only when there is melting above a near-surface cold layer that refreezes
  const pl = mePl > 0 && rePl > 0 ? clip100((pi / 100) * clip100(2.3 * rePl - 42 * Math.log(mePl + 1) + 3)) : 0;
  // c. Freezing rain, which is rain when the surface wet-bulb is above 0 °C
  let fzI = clip100(-2.1 * reFz + 0.2 * meAll + 458);
  if (meAll < FZRA_RAMP_ME) fzI *= 0.2 * meAll;
  let fz = clip100(100 - pi + (pi / 100) * fzI);
  let ra = 0;
  if (tw[0] > 0) {
    ra = fz;
    fz = 0;
  }
  const pct = [ra, sn, pl, fz];
  let best = 0;
  for (let k = 1; k < 4; k++) if (pct[k] >= pct[best]) best = k;
  return {
    probs: pct.map((v) => v / 100) as BourgouinResult['probs'],
    best: pct[best] > 0 ? BOURGOUIN_TYPES[best] : null,
    probIce: pi,
    meAll,
    reFz,
    mePl,
    rePl,
    generationTop: ice.top,
  };
}
