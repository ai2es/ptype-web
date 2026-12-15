import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditMeta } from '../recording/gesture';
import { buildAnnotations, degrees, labelBox, layerValues, LINE_H, metres, textWidth } from './annotations';
import { editThermo, type EditOptions, type Profile } from './profile';
import { geometry, M, P_BASE, P_TOP, type Geometry } from './skewtGeometry';
import { soundingLayers } from './stats';
import { wetBulbProfile, wetBulbZeroHeight } from './wetBulb';

const ISOBARS = [1000, 925, 850, 700, 600, 500];
/** Legend in the plot's upper-left corner: padding, height of a row and length of a colour swatch, px. */
const LEGEND = { pad: 6, row: 13, swatch: 14 };
const T_COLOR = '#c62828';
const TD_COLOR = '#2e7d32';
const TW_COLOR = '#8e44ad';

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

/** Quads between the temperature trace and the 0 °C isotherm, split at each crossing. */
function freezingAreas(p: Profile, { xOf, yOf }: Geometry) {
  const pts: { t: number; p: number }[] = [];
  for (let k = 0; k < p.t.length; k++) {
    pts.push({ t: p.t[k], p: p.p[k] });
    if (k < p.t.length - 1 && Math.sign(p.t[k]) !== Math.sign(p.t[k + 1]) && p.t[k] !== p.t[k + 1]) {
      const f = (0 - p.t[k]) / (p.t[k + 1] - p.t[k]);
      pts.push({ t: 0, p: Math.exp(Math.log(p.p[k]) + f * (Math.log(p.p[k + 1]) - Math.log(p.p[k]))) });
    }
  }
  const areas: { d: string; warm: boolean }[] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const mean = (a.t + b.t) / 2;
    if (mean === 0) continue;
    areas.push({
      warm: mean > 0,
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
  const geom = useMemo(() => geometry(size.W, size.H), [size]);
  const { W, H, w, h, xOf, yOf, degPerPx } = geom;
  const layers = useMemo(() => soundingLayers(profile.t, profile.heights), [profile]);
  // The wet-bulb temperature is worked out from the profile on screen, so it follows a drag as it happens.
  const tw = useMemo(() => (showWetBulb ? wetBulbProfile(profile) : null), [profile, showWetBulb]);
  const wetBulbZero = useMemo(() => (tw ? wetBulbZeroHeight(tw, profile.heights) : null), [tw, profile]);
  const notes = useMemo(() => buildAnnotations(profile, layers, geom, wetBulbZero), [profile, layers, geom, wetBulbZero]);
  const warmLayers = layers.filter((l) => l.warm);
  const coldLayers = layers.filter((l) => !l.warm);
  const total = (ls: typeof layers) => layerValues({ energy: ls.reduce((a, l) => a + l.energy, 0), depth: ls.reduce((a, l) => a + l.depth, 0) });
  /** Said in the legend when there is nothing to label, so an empty plot reads as a result. */
  const noLayers = layers.length ? null : profile.t.every((v) => v <= 0) ? 'All below 0 °C' : profile.t.every((v) => v >= 0) ? 'All above 0 °C' : null;
  // The legend: the key to the traces, and under it what has no one place on the plot.
  const legendRows: { name: string; value?: string; tone?: 'warm' | 'cold' }[] = [];
  if (warmLayers.length > 1) legendRows.push({ name: 'Total melting', value: total(warmLayers), tone: 'warm' });
  if (coldLayers.length > 1) legendRows.push({ name: 'Total refreezing', value: total(coldLayers), tone: 'cold' });
  if (noLayers) legendRows.push({ name: noLayers });
  /**
   * Said beside the wet-bulb's key: that it has no 0 °C level to mark, unless the line above already says so,
   * or the height of that level when the plot was too full to write it beside its mark.
   */
  const wetBulbSide = !tw || wetBulbZero !== null ? null : tw[0] > 0 ? 'above 0 °C' : 'below 0 °C';
  const wetBulbNote = wetBulbSide
    ? noLayers?.endsWith(wetBulbSide) ? null : `all ${wetBulbSide}`
    : wetBulbZero !== null && !notes.labels.some((l) => l.kind === 'wetbulb') ? `0 °C at ${metres(wetBulbZero)}` : null;
  /** Rows of the legend that are keys to the traces: the wet-bulb's is under the other two. */
  const keyRows = tw ? 2 : 1;
  const tdKeyX = LEGEND.pad + LEGEND.swatch + 4 + textWidth('Temperature') + 10;
  const legendW = 2 * LEGEND.pad + Math.max(
    tdKeyX - LEGEND.pad + LEGEND.swatch + 4 + textWidth('Dewpoint'),
    tw ? LEGEND.swatch + 4 + textWidth('Wet-bulb') + (wetBulbNote ? 4 + 1.04 * textWidth(wetBulbNote) : 0) : 0,
    ...legendRows.map((r) => textWidth(r.name) + (r.value ? 3 + 1.04 * textWidth(r.value) : 0)),
  );
  const legendH = (keyRows + legendRows.length) * LEGEND.row + 5;
  const legendY = (k: number) => 2.5 + (k + 0.5) * LEGEND.row;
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
  const adiabats = [];
  for (let theta = 250; theta <= 330; theta += 10) adiabats.push(theta);
  const pSteps = Array.from({ length: 25 }, (_, k) => P_BASE - k * 25);
  const barbX = w + 30;

  return (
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
              x1={xOf(t, P_BASE)} y1={h} x2={xOf(t, P_TOP)} y2={0}
            />
          ))}
          {ISOBARS.map((p) => (
            <line key={p} className="isobar" x1={0} x2={w} y1={yOf(p)} y2={yOf(p)} />
          ))}
          {freezingAreas(profile, geom).map((a, k) => (
            <path key={k} d={a.d} className={a.warm ? 'area-warm' : 'area-cold'} />
          ))}
          {/* The legend's box is under the traces and its words are over them, so that in cold, dry air, where
              the traces run through this corner, neither hides the other. */}
          <rect className="legend-box" x={5} y={5} width={legendW} height={legendH} rx={3} />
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
            profile[which].map((v, k) => (
              <circle
                key={`${which}${k}`}
                className="handle"
                cx={xOf(v, profile.p[k])}
                cy={yOf(profile.p[k])}
                r={4.5}
                fill={which === 't' ? T_COLOR : TD_COLOR}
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
            )),
          )}
          {/* The values of the melting and refreezing layers, written beside what they measure. They take no
              pointer events, so a handle under a label can still be dragged. */}
          <g className="annot">
            {notes.extremes.map((e, k) => (
              <circle key={k} className="annot-ring" cx={e.x} cy={e.y} r={7.5} />
            ))}
            {notes.labels.map((l, k) => {
              const b = labelBox(l);
              return l.leader ? (
                <line key={k} className="annot-leader" x1={l.ax} y1={l.ay} x2={l.ax < b.x0 ? b.x0 - 2 : l.ax > b.x1 ? b.x1 + 2 : l.ax} y2={l.ay < b.y0 ? b.y0 : l.ay > b.y1 ? b.y1 : l.y} />
              ) : null;
            })}
            <g className="skewt-legend" transform="translate(5,5)">
              <line x1={LEGEND.pad} x2={LEGEND.pad + LEGEND.swatch} y1={legendY(0)} y2={legendY(0)} stroke={T_COLOR} />
              <text x={LEGEND.pad + LEGEND.swatch + 4} y={legendY(0)} dominantBaseline="central">Temperature</text>
              <line x1={tdKeyX} x2={tdKeyX + LEGEND.swatch} y1={legendY(0)} y2={legendY(0)} stroke={TD_COLOR} />
              <text x={tdKeyX + LEGEND.swatch + 4} y={legendY(0)} dominantBaseline="central">Dewpoint</text>
              {tw && (
                <>
                  <line className="wet-bulb" x1={LEGEND.pad} x2={LEGEND.pad + LEGEND.swatch} y1={legendY(1)} y2={legendY(1)} stroke={TW_COLOR} />
                  <text x={LEGEND.pad + LEGEND.swatch + 4} y={legendY(1)} dominantBaseline="central">
                    Wet-bulb
                    {wetBulbNote && <tspan className="wet" dx={4}>{wetBulbNote}</tspan>}
                  </text>
                </>
              )}
              {legendRows.map((r, k) => (
                <text key={r.name} x={LEGEND.pad} y={legendY(k + keyRows)} dominantBaseline="central">
                  {r.name}
                  {r.value && <tspan className={r.tone} dx={3}>{r.value}</tspan>}
                </text>
              ))}
            </g>
            {notes.labels.map((l, k) => (
              <text key={k} className={`annot-label ${l.tone}`} textAnchor={l.anchor} dominantBaseline="central">
                {l.lines.map((s, n) => (
                  <tspan key={n} className={l.kind === 'layer' && n === 0 ? 'annot-name' : undefined} x={l.x} y={l.y + (n - (l.lines.length - 1) / 2) * LINE_H}>{s}</tspan>
                ))}
              </text>
            ))}
          </g>
        </g>
        <rect x={0} y={0} width={w} height={h} className="plot-frame" />
        {ISOBARS.map((p) => (
          <text key={p} className="axis-label" x={-5} y={yOf(p)} textAnchor="end" dominantBaseline="middle">{p}</text>
        ))}
        {[-30, -20, -10, 0, 10, 20, 30].map((t) => (
          <text key={t} className="axis-label" x={xOf(t, P_BASE)} y={h + 14} textAnchor="middle">{t}</text>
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
      {noLayers && <li>{noLayers}</li>}
      {layers.map((l, k) => (
        <li key={k}>
          {l.warm ? 'Melting' : 'Refreezing'} layer from {metres(l.base)} to {metres(l.top)} above ground: {layerValues(l)} deep,{' '}
          {l.warm ? 'warmest' : 'coldest'} {degrees(l.extreme)}
        </li>
      ))}
      {warmLayers.length > 1 && <li>Total melting {total(warmLayers)}</li>}
      {coldLayers.length > 1 && <li>Total refreezing {total(coldLayers)}</li>}
      {wetBulbText && <li>{wetBulbText}</li>}
    </ul>
    </div>
  );
}
