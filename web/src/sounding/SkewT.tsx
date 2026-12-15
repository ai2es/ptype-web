import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditMeta } from '../recording/gesture';
import { PTYPE_STYLES } from '../config/ptypeStyle';
import { buildAnnotations, degrees, keyOf, labelBox, layerValues, LINE_H, metres } from './annotations';
import { BOURGOUIN_TYPES, revisedBourgouin } from './bourgouin';
import { editThermo, type EditOptions, type Profile } from './profile';
import { adiabatsIn, geometry, isobarsIn, M, pressureRange, type Geometry } from './skewtGeometry';
import { soundingLayers, zeroLevels } from './stats';
import { wetBulbProfile, wetBulbZeroHeight } from './wetBulb';

const T_COLOR = '#c62828';
const TD_COLOR = '#2e7d32';
const TW_COLOR = '#8e44ad';
const HANDLE_R = 4.5;
/** Closest the centres of a level's temperature and dewpoint handles are drawn, px, so that where the two
 *  traces meet (saturated air) the handles only partly overlap and either can still be grabbed. */
const HANDLE_SEP = 1.4 * HANDLE_R;

const line = (pts: [number, number][]) => pts.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');

/** SVG path for a wind barb with its base at the origin and the staff pointing up. */
export function barbPath(speedKt: number): string {
  let s = Math.round(speedKt / 5) * 5;
  if (s < 5) return 'M-2.5,0A2.5,2.5 0 1,0 2.5,0A2.5,2.5 0 1,0 -2.5,0';
  const L = 24;
  let d = `M0,0L0,${-L}`;
  let pos = -L;
  while (s >= 50) {
    d += `M0,${pos}L9,${pos + 2.5}L0,${pos + 5}Z`;
    pos += 7;
    s -= 50;
  }
  while (s >= 10) {
    d += `M0,${pos}L9,${pos - 3}`;
    pos += 3.5;
    s -= 10;
  }
  if (s >= 5) {
    if (pos === -L) pos += 3.5;
    d += `M0,${pos}L4.5,${pos - 1.5}`;
  }
  return d;
}

/** Quads between a temperature trace (dry-bulb or wet-bulb) and the 0 °C isotherm, split at each crossing. */
function freezingAreas(t: number[], p: number[], { xOf, yOf }: Geometry) {
  const pts: { t: number; p: number }[] = [];
  for (let k = 0; k < t.length; k++) {
    pts.push({ t: t[k], p: p[k] });
    if (k < t.length - 1 && Math.sign(t[k]) !== Math.sign(t[k + 1]) && t[k] !== t[k + 1]) {
      const f = (0 - t[k]) / (t[k + 1] - t[k]);
      pts.push({ t: 0, p: Math.exp(Math.log(p[k]) + f * (Math.log(p[k + 1]) - Math.log(p[k]))) });
    }
  }
  // Cold air above the highest 0 °C level is where the precipitation forms, not a refreezing layer: it is
  // shaded more faintly, so that each strongly shaded area is one of the labelled layers.
  const highest = pts.reduce((last, q, k) => (q.t === 0 ? k : last), 0);
  const areas: { d: string; kind: 'warm' | 'cold' | 'aloft' }[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const mean = (a.t + b.t) / 2;
    if (mean === 0) continue;
    areas.push({
      kind: mean > 0 ? 'warm' : k >= highest ? 'aloft' : 'cold',
      d: `${line([[xOf(a.t, a.p), yOf(a.p)], [xOf(b.t, b.p), yOf(b.p)], [xOf(0, b.p), yOf(b.p)], [xOf(0, a.p), yOf(a.p)]])}Z`,
    });
  }
  return areas;
}

interface Props {
  profile: Profile;
  original: Profile;
  modified: boolean;
  edit: EditOptions;
  /** Draw the wet-bulb temperature and mark the highest level where it is 0 °C. */
  showWetBulb: boolean;
  /** `delta`: how far the grabbed level has moved, deg C. */
  onEdit(profile: Profile, delta: number[]): void;
  onEditStart(meta: EditMeta): void;
  onEditEnd(): void;
}

export function SkewT({ profile, original, modified, edit, showWetBulb, onEdit, onEditStart, onEditEnd }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 400, H: 430 });
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const measure = () => {
      const W = Math.round(el.clientWidth);
      const H = Math.round(el.clientHeight);
      if (W > 0 && H > 0) setSize((s) => (s.W === W && s.H === H ? s : { W, H }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The pressure range comes from the profile's pressures, which no edit changes, so the plot holds still
  // while a handle is dragged. The edited profile has a new array each time, hence the two numbers.
  const { base, top } = pressureRange(profile.p);
  const geom = useMemo(() => geometry(size.W, size.H, { base, top }), [size, base, top]);
  const { W, H, w, h, pBase, pTop, xOf, yOf, degPerPx } = geom;
  // The wet-bulb temperature is worked out from the profile on screen, so it and everything made from it
  // follow a drag as it happens. When it is shown, the melting and refreezing layers are its layers: the
  // shading, the layers' temperatures, the energies in the key and the Bourgouin type all come from it.
  // When it is hidden they all come from the temperature instead.
  const tw = useMemo(() => (showWetBulb ? wetBulbProfile(profile) : null), [profile, showWetBulb]);
  const basis = tw ?? profile.t;
  const layers = useMemo(() => soundingLayers(basis, profile.heights), [basis, profile.heights]);
  const wetBulbZero = useMemo(() => (tw ? wetBulbZeroHeight(tw, profile.heights) : null), [tw, profile]);
  // The revised Bourgouin method (Birk et al. 2021) on this sounding. Its melting and refreezing energies
  // are the totals the key gives.
  const bourgouin = useMemo(() => revisedBourgouin(profile, basis), [profile, basis]);
  const key = useMemo(() => keyOf({ t: basis }, layers, tw && { zero: wetBulbZero, surface: tw[0] }), [basis, layers, tw, wetBulbZero]);
  const notes = useMemo(() => {
    // The 0 °C levels marked are those of the shaded trace. The wet-bulb's highest has its own, named label.
    const zeros = zeroLevels(basis, profile.heights).filter((z) => z !== wetBulbZero);
    return buildAnnotations(profile, layers, geom, { zeroLevels: zeros, wetBulbZero });
  }, [profile, basis, layers, geom, wetBulbZero]);
  const basisName = tw ? 'Wet-bulb' : 'Temperature';
  /** Beside the wet-bulb's key: that it has no 0 °C level, or that level's height when the plot had no room for it. */
  const wetBulbNote = key.wetBulb && (key.wetBulb.all ?? (notes.labels.some((l) => l.kind === 'wetbulb') ? null : key.wetBulb.height));
  const bestStyle = bourgouin.best && PTYPE_STYLES.find((s) => s.id === bourgouin.best);
  const bestProb = bourgouin.best ? bourgouin.probs[BOURGOUIN_TYPES.indexOf(bourgouin.best)] : 0;
  const bourgouinText = bestStyle ? `${bestStyle.label} ${Math.round(bestProb * 100)}%` : 'no type';
  const bourgouinTitle = `Revised Bourgouin (Birk et al. 2021) on the ${tw ? 'wet-bulb' : 'dry-bulb'} temperature, independent probabilities: ${PTYPE_STYLES.map((s) => {
    const k = BOURGOUIN_TYPES.indexOf(s.id);
    return `${s.label} ${Math.round(bourgouin.probs[k] * 100)}%`;
  }).join(', ')}. Ice in cloud ${Math.round(bourgouin.probIce)}%.`;
  const joules = (e: number) => `${Math.trunc(e)} J/kg`;
  const drag = useRef<{ start: Profile; which: 't' | 'td'; idx: number; x0: number } | null>(null);

  const onDown = (which: 't' | 'td', idx: number) => (e: React.PointerEvent<SVGCircleElement>) => {
    drag.current = { start: profile, which, idx, x0: e.clientX };
    onEditStart({ source: 'skewt', var: which, input: 'drag', level: idx });
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: React.PointerEvent<SVGCircleElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = (e.clientX - d.x0) * degPerPx;
    onEdit(editThermo(d.start, d.which, d.idx, delta, edit), [delta]);
  };
  const onUp = () => {
    if (drag.current) onEditEnd();
    drag.current = null;
  };
  /** Arrow keys nudge the focused point by 0.5 °C. */
  const onKey = (which: 't' | 'td', idx: number) => (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.key === 'ArrowLeft' ? -0.5 : 0.5;
    onEditStart({ source: 'skewt', var: which, input: 'key', level: idx });
    onEdit(editThermo(profile, which, idx, delta, edit), [delta]);
  };

  const trace = (t: number[], p: number[]) => line(t.map((v, k) => [xOf(v, p[k]), yOf(p[k])]));
  /** The wet-bulb's 0 °C level in words, for the list a screen reader is given. */
  const wetBulbText = !tw ? null : wetBulbZero !== null
    ? `Highest wet-bulb 0 °C level ${metres(wetBulbZero)} above ground`
    : `Wet-bulb temperature ${tw[0] > 0 ? 'above' : 'below'} 0 °C at every level`;
  const isotherms = [];
  for (let t = -100; t <= 40; t += 5) isotherms.push(t);
  const adiabats = adiabatsIn(geom);
  const isobars = isobarsIn(geom);
  const pSteps: number[] = [];
  for (let p = pBase; p > pTop; p -= 25) pSteps.push(p);
  pSteps.push(pTop);
  const barbX = w + 30;

  return (
    <>
    <div ref={wrapRef} className="skewt-wrap">
    <svg className="skewt" width={W} height={H} role="img" aria-label={`Skew-T log-p diagram of temperature${tw ? ', dewpoint and wet-bulb temperature' : ' and dewpoint'} with wind barbs`}>
      <defs>
        <clipPath id="skewt-clip">
          <rect x={0} y={0} width={w} height={h} />
        </clipPath>
      </defs>
      <g transform={`translate(${M.left},${M.top})`}>
        <rect x={0} y={0} width={w} height={h} className="plot-bg" />
        <g clipPath="url(#skewt-clip)">
          {adiabats.map((theta) => (
            <path
              key={theta}
              className="adiabat"
              d={line(pSteps.map((p) => [xOf(theta * Math.pow(p / 1000, 0.2857) - 273.15, p), yOf(p)]))}
            />
          ))}
          {isotherms.map((t) => (
            <line
              key={t}
              className={t === 0 ? 'isotherm zero' : 'isotherm'}
              x1={xOf(t, pBase)} y1={h} x2={xOf(t, pTop)} y2={0}
            />
          ))}
          {isobars.map((p) => (
            <line key={p} className="isobar" x1={0} x2={w} y1={yOf(p)} y2={yOf(p)} />
          ))}
          {freezingAreas(basis, profile.p, geom).map((a, k) => (
            <path key={k} d={a.d} className={`area-${a.kind}`} />
          ))}
          {modified && (
            <>
              <path className="trace original" d={trace(original.td, original.p)} stroke={TD_COLOR} />
              <path className="trace original" d={trace(original.t, original.p)} stroke={T_COLOR} />
            </>
          )}
          {/* Under the other two, which it lies between, and with no handles: it is worked out, not edited. */}
          {tw && <path className="trace wet-bulb" d={trace(tw, profile.p)} stroke={TW_COLOR} />}
          <path className="trace" d={trace(profile.td, profile.p)} stroke={TD_COLOR} />
          <path className="trace" d={trace(profile.t, profile.p)} stroke={T_COLOR} />
          {notes.crossings.map((c, k) => (
            <g key={k}>
              {c.guideTo !== undefined && <line className={c.wet ? 'annot-guide wet' : 'annot-guide'} x1={c.x} x2={c.guideTo} y1={c.y} y2={c.y} />}
              <circle className={c.wet ? 'annot-dot wet' : 'annot-dot'} cx={c.x} cy={c.y} r={3} />
            </g>
          ))}
          {(['td', 't'] as const).map((which) =>
            profile[which].map((v, k) => {
              // A value off the temperature scale, as the dewpoint of dry air at 5 km often is, keeps its handle
              // at the edge of the plot, drawn hollow, where it can still be seen and dragged.
              const x = xOf(v, profile.p[k]);
              // Where the traces meet or nearly do, the two handles are drawn a little apart.
              const xt = xOf(profile.t[k], profile.p[k]);
              const xd = xOf(profile.td[k], profile.p[k]);
              const short = HANDLE_SEP - (xt - xd);
              const shown = short > 0 ? x + (which === 't' ? short / 2 : -short / 2) : x;
              const cx = Math.min(w - HANDLE_R, Math.max(HANDLE_R, shown));
              return (
              <circle
                key={`${which}${k}`}
                className={cx === shown ? 'handle' : 'handle off-scale'}
                cx={cx}
                cy={yOf(profile.p[k])}
                r={HANDLE_R}
                fill={which === 't' ? T_COLOR : TD_COLOR}
                color={which === 't' ? T_COLOR : TD_COLOR}
                tabIndex={0}
                role="slider"
                aria-label={`${which === 't' ? 'Temperature' : 'Dewpoint'} at ${profile.heights[k]} m`}
                aria-valuenow={Number(v.toFixed(1))}
                aria-valuetext={`${v.toFixed(1)} °C`}
                onPointerDown={onDown(which, k)}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onKeyDown={onKey(which, k)}
              >
                <title>{`${which === 't' ? 'T' : 'Td'} ${v.toFixed(1)} °C · ${profile.heights[k]} m AGL · ${profile.p[k].toFixed(0)} hPa`}</title>
              </circle>
              );
            }),
          )}
          {/* The layers' temperatures, the 0 °C heights and the surface temperature. They take no pointer
              events, so a handle under a label can still be dragged. */}
          <g className="annot">
            {notes.extremes.map((e, k) => (
              <g key={k}>
                {e.guideTo !== undefined && <line className={`annot-guide ${e.warm ? 'warm' : 'cold'}`} x1={e.x + (e.guideTo > e.x ? 7.5 : -7.5)} x2={e.guideTo} y1={e.y} y2={e.y} />}
                <circle className="annot-ring" cx={e.x} cy={e.y} r={7.5} />
              </g>
            ))}
            {notes.labels.map((l, k) => {
              const b = labelBox(l);
              return l.leader ? (
                <line key={k} className="annot-leader" x1={l.ax} y1={l.ay} x2={l.ax < b.x0 ? b.x0 - 2 : l.ax > b.x1 ? b.x1 + 2 : l.ax} y2={l.ay < b.y0 ? b.y0 : l.ay > b.y1 ? b.y1 : l.y} />
              ) : null;
            })}
            {notes.labels.map((l, k) => (
              <text key={k} className={`annot-label ${l.tone}`} textAnchor={l.anchor} dominantBaseline="central">
                {l.lines.map((s, n) => (
                  <tspan key={n} x={l.x} y={l.y + (n - (l.lines.length - 1) / 2) * LINE_H}>{s}</tspan>
                ))}
              </text>
            ))}
          </g>
        </g>
        <rect x={0} y={0} width={w} height={h} className="plot-frame" />
        {isobars.map((p) => (
          <text key={p} className="axis-label" x={-5} y={yOf(p)} textAnchor="end" dominantBaseline="middle">{p}</text>
        ))}
        {[-30, -20, -10, 0, 10, 20, 30].map((t) => (
          <text key={t} className="axis-label" x={xOf(t, pBase)} y={h + 14} textAnchor="middle">{t}</text>
        ))}
        <text className="axis-title" x={w / 2} y={h + 25} textAnchor="middle">°C</text>
        <text className="axis-title" x={-28} y={-2}>hPa</text>
        {profile.heights.map((z, k) =>
          k % 2 === 0 ? (
            <g key={z} transform={`translate(${barbX},${yOf(profile.p[k])})`}>
              <path
                className="barb"
                d={barbPath(Math.hypot(profile.u[k], profile.v[k]) * 1.94384)}
                transform={`rotate(${(Math.atan2(-profile.u[k], -profile.v[k]) * 180) / Math.PI})`}
              />
            </g>
          ) : null,
        )}
        {profile.heights.map((z, k) =>
          z % 1000 === 0 ? (
            <text key={z} className="height-label" x={w + 3} y={yOf(profile.p[k])} dominantBaseline="middle">{z / 1000} km</text>
          ) : null,
        )}
      </g>
    </svg>
    {/* The drawing is one image to a screen reader, so the values on it are repeated as text. */}
    <ul className="visually-hidden">
      <li>Surface temperature {degrees(profile.t[0])}</li>
      {key.all && <li>{key.all}</li>}
      {layers.map((l, k) => (
        <li key={k}>
          {tw ? 'Wet-bulb ' : ''}{l.warm ? (tw ? 'melting' : 'Melting') : tw ? 'refreezing' : 'Refreezing'} layer from {metres(l.base)} to {metres(l.top)} above ground: {layerValues(l)} deep,{' '}
          {l.warm ? 'warmest' : 'coldest'} {degrees(l.extreme)}
        </li>
      ))}
      {wetBulbText && <li>{wetBulbText}</li>}
    </ul>
    </div>
    {/* The key to the traces, and under it what has no one place on the plot. */}
    <div className="skewt-key">
      <div className="skewt-key-row" aria-hidden="true">
        <span className="swatch-item"><i style={{ background: T_COLOR }} />Temperature</span>
        <span className="swatch-item"><i style={{ background: TD_COLOR }} />Dewpoint</span>
        {key.wetBulb && (
          <span className="swatch-item">
            <i className="thin" style={{ background: TW_COLOR }} />Wet-bulb
            {wetBulbNote && <b className="wet">{wetBulbNote}</b>}
          </span>
        )}
        {key.all && <span>{key.all}</span>}
      </div>
      <div className="skewt-key-row">
        <span title={`${basisName} melting energy, the whole column`}>Total melting <b className="warm">{joules(bourgouin.meAll)}</b></span>
        <span title={`${basisName} refreezing energy beneath the warm layers aloft`}>Total refreezing <b className="cold">{joules(bourgouin.reFz)}</b></span>
        <span className="bourgouin" title={bourgouinTitle} aria-live="polite">
          Bourgouin <b style={bestStyle ? { color: bestStyle.color } : undefined}>{bourgouinText}</b>
        </span>
      </div>
    </div>
    </>
  );
}
