/**
 * Wet-bulb temperature for the skew-T, by Normand's rule: lift the air dry-adiabatically to its lifting
 * condensation level, then bring it back down the pseudoadiabat to the pressure it started from. This is the
 * wet-bulb temperature SHARPpy, BUFKIT and MetPy's `wet_bulb_temperature` draw.
 *
 * Accuracy: within 0.02 °C of MetPy 1.7.1 over the cases in wetBulb.test.ts, which span -25 to 35 °C, 500 to
 * 1013 hPa and dewpoint depressions up to 40 °C. What difference there is comes from the vapour pressure
 * formula (Bolton's here, as in the rest of the site) and from holding the latent heat constant, not from the
 * integration. This adiabatic wet-bulb is itself a little lower than the isobaric one a psychrometer reads,
 * usually by a fraction of a degree, which is more than the error of the calculation.
 */
import { dewpointFromVapPres, satVapPres } from './profile';

const KELVIN = 273.15;
/** Gas constant and specific heat of dry air, J/(kg K), latent heat of vaporisation, J/kg, and Rd/Rv. */
const RD = 287.05;
const CP = 1004.7;
const LV = 2.501e6;
const EPSILON = 0.622;
const KAPPA = RD / CP;
/** Longest step down the pseudoadiabat, in ln(pressure): about 20 hPa near the ground. */
const MAX_STEP = 0.02;

/** Slope of the pseudoadiabat, dT/d(ln p), at a temperature in kelvin and a pressure in hPa. */
function moistSlope(tK: number, p: number): number {
  const es = satVapPres(tK - KELVIN);
  const rs = (EPSILON * es) / (p - es);
  return (RD * tK + LV * rs) / (CP + (LV * LV * rs * EPSILON) / (RD * tK * tK));
}

/** Wet-bulb temperature, deg C, from temperature and dewpoint, deg C, and pressure, hPa. */
export function wetBulb(tC: number, tdC: number, p: number): number {
  if (!(tdC < tC)) return tC + 0 * tdC * p; // Saturated: the wet-bulb is the temperature. NaN stays NaN.
  const tK = tC + KELVIN;
  const e = satVapPres(tdC);
  // Lifting condensation level: where the parcel, cooling dry-adiabatically, meets its own dewpoint, which
  // falls as the pressure does because the mixing ratio is kept. Each pass shrinks the error about sixfold.
  let pLcl = p;
  let tLcl = tK;
  for (let k = 0; k < 30; k++) {
    tLcl = dewpointFromVapPres((e * pLcl) / p) + KELVIN;
    const next = p * Math.pow(tLcl / tK, 1 / KAPPA);
    const moved = Math.abs(next - pLcl);
    pLcl = next;
    if (moved < 1e-4) break;
  }
  // Down the pseudoadiabat to the starting pressure, by fourth-order Runge-Kutta in ln p.
  const span = Math.log(p / pLcl);
  const n = Math.max(1, Math.ceil(span / MAX_STEP));
  const dx = span / n;
  let t = tLcl;
  let x = Math.log(pLcl);
  for (let k = 0; k < n; k++) {
    const k1 = moistSlope(t, Math.exp(x));
    const k2 = moistSlope(t + (dx / 2) * k1, Math.exp(x + dx / 2));
    const k3 = moistSlope(t + (dx / 2) * k2, Math.exp(x + dx / 2));
    const k4 = moistSlope(t + dx * k3, Math.exp(x + dx));
    t += (dx / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    x += dx;
  }
  return t - KELVIN;
}

/** Wet-bulb temperature at each level of a profile, deg C. */
export function wetBulbProfile(p: { t: number[]; td: number[]; p: number[] }): number[] {
  return p.t.map((t, k) => wetBulb(t, p.td[k], p.p[k]));
}

/**
 * Height of the highest level where the wet-bulb temperature crosses 0 °C, in the units of `heights`, found
 * between levels as the 0 °C levels of the temperature are (stats.ts). Null when it never crosses.
 */
export function wetBulbZeroHeight(tw: number[], heights: number[]): number | null {
  for (let k = tw.length - 2; k >= 0; k--) {
    const a = tw[k];
    const b = tw[k + 1];
    if (Math.sign(a) === Math.sign(b) || Number.isNaN(a) || Number.isNaN(b)) continue;
    return heights[k] + (a / (a - b)) * (heights[k + 1] - heights[k]);
  }
  return null;
}
