/**
 * Rebuilds what was on screen from a recording, one event at a time. Pure functions: the replay bar shows
 * the frames in the app, and tools/ptype_recording.py follows the same rules in Python.
 */
import type { Prediction } from '../model/evidential';
import { editThermo, editWind, type Profile } from '../sounding/profile';
import { CLASSES, type EditOptionFields, type EventOf, type LayerFields, type LonLat, type MapViewFields, type PredictionFields, type ProfileVars, type RecEvent, type TimeFields } from './events';

export interface ReplaySounding {
  id: number;
  cell: LonLat | null;
  original: Profile;
  current: Profile;
  originalPrediction?: Prediction;
  prediction?: Prediction;
}

export interface ReplayState {
  time: TimeFields;
  point: LonLat | null;
  mapView: MapViewFields | null;
  layers: LayerFields;
  editOption: EditOptionFields;
  /** null while no sounding is open, or between a click and the sounding arriving. */
  sounding: ReplaySounding | null;
}

export interface ReplayFrame {
  /** Milliseconds since the recording started. */
  ms: number;
  /** Index of the event this frame belongs to. */
  event: number;
  /** False for the in-between positions of a drag. */
  final: boolean;
  /** What happened, for the replay bar. */
  label: string;
  state: ReplayState;
}

function prediction(f: PredictionFields): Prediction | undefined {
  return f.probs && f.uncertainty !== null ? { probs: CLASSES.map((c) => f.probs![c]), u: f.uncertainty } : undefined;
}

const withVars = (base: Profile, v: ProfileVars): Profile => ({ ...base, t: [...v.t], td: [...v.td], u: [...v.u], v: [...v.v] });

export function initialState(start: EventOf<'session_start'>): ReplayState {
  return { time: start.time, point: start.point, mapView: start.map_view, layers: start.layers, editOption: start.edit_option, sounding: null };
}

/** The state after `ev`, given the state before it. */
export function applyEvent(state: ReplayState, ev: RecEvent): ReplayState {
  switch (ev.type) {
    case 'session_start':
      return initialState(ev);
    case 'time':
      return { ...state, time: { init: ev.init, fhour: ev.fhour, valid: ev.valid, mode: ev.mode } };
    case 'map_view':
      return { ...state, mapView: { lon: ev.lon, lat: ev.lat, zoom: ev.zoom } };
    case 'layers': {
      const { activeFields, showPtype, showBourgouin, showUncertainty, maskToPrecip, ptypeOpacity, boundaries, places, basemap } = ev;
      return { ...state, layers: { activeFields, showPtype, showBourgouin, showUncertainty, maskToPrecip, ptypeOpacity, boundaries, places, basemap } };
    }
    case 'point':
      return { ...state, point: ev.point, sounding: ev.point ? state.sounding : null };
    case 'edit_option':
      return { ...state, editOption: { editSigma: ev.editSigma, lockRh: ev.lockRh } };
    case 'sounding_load': {
      const original: Profile = { ...ev.profile };
      const originalPrediction = prediction(ev);
      return {
        ...state,
        sounding: {
          id: ev.sounding_id,
          cell: ev.cell,
          original,
          current: ev.current ? withVars(original, ev.current.after) : original,
          originalPrediction,
          prediction: ev.current ? prediction(ev.current) : originalPrediction,
        },
      };
    }
    case 'edit':
      if (!state.sounding) return state;
      return { ...state, sounding: { ...state.sounding, current: withVars(state.sounding.original, ev.after), prediction: prediction(ev) } };
    case 'reset':
      if (!state.sounding) return state;
      return { ...state, sounding: { ...state.sounding, current: state.sounding.original, prediction: state.sounding.originalPrediction } };
    default:
      return state;
  }
}

/**
 * The profile part-way through an edit, when the grabbed level had moved by `d` (see `path` in events.ts).
 * A run of key presses is treated as one move of their total, which differs from what was on screen only
 * where dewpoint was being held at or below temperature.
 */
export function partialEdit(before: Profile, ev: EventOf<'edit'>, d: number[]): Profile {
  const opts = { sigma: ev.sigma, lockRh: ev.lock_rh };
  return ev.var === 'wind' ? editWind(before, ev.level, d[0], d[1] ?? 0, opts) : editThermo(before, ev.var, ev.level, d[0], opts);
}

const signed = (x: number, digits = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(digits)}`;
const place = (p: LonLat) => `${Math.abs(p.lat).toFixed(2)}°${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(2)}°${p.lon < 0 ? 'W' : 'E'}`;

export function describe(ev: RecEvent): string {
  switch (ev.type) {
    case 'session_start':
      return 'Recording started';
    case 'session_stop':
      return 'Recording stopped';
    case 'time':
      return `${ev.init ? `${ev.init.slice(0, 10)} ${ev.init.slice(11, 13)}Z` : 'No run'} F${String(ev.fhour).padStart(2, '0')}${ev.cause === 'play' ? ' (animation)' : ''}`;
    case 'map_view':
      return `Map moved to ${place(ev)}, zoom ${ev.zoom.toFixed(1)}`;
    case 'layers':
      return `Layers changed: ${ev.changed.join(', ')}`;
    case 'point':
      return ev.point ? `Clicked ${place(ev.point)}` : 'Sounding closed';
    case 'sounding_load':
      return `Sounding at ${place(ev.cell ?? ev.point ?? { lon: 0, lat: 0 })}`;
    case 'edit_option':
      return `Drag width ${ev.editSigma}, keep RH ${ev.lockRh ? 'on' : 'off'}`;
    case 'edit': {
      const at = `at ${ev.height_m} m`;
      if (ev.var === 'wind') return `Wind ${signed(ev.delta.u ?? 0)}, ${signed(ev.delta.v ?? 0)} m/s ${at}`;
      return `${ev.var === 't' ? 'Temperature' : 'Dewpoint'} ${signed(ev.delta[ev.var] ?? 0)} °C ${at}`;
    }
    case 'reset':
      return 'Sounding reset';
  }
}

/** Every state the session went through, with the in-between positions of each drag. */
export function buildFrames(events: RecEvent[]): ReplayFrame[] {
  const first = events[0];
  if (!first || first.type !== 'session_start') return [];
  const frames: ReplayFrame[] = [];
  let state = initialState(first);
  events.forEach((ev, k) => {
    const label = describe(ev);
    if (ev.type === 'edit' && state.sounding) {
      const before = state.sounding;
      const began = ev.ms - ev.duration_ms;
      for (const [ms, ...d] of ev.path.slice(0, -1)) {
        frames.push({ ms: began + ms, event: k, final: false, label, state: { ...state, sounding: { ...before, current: partialEdit(before.current, ev, d) } } });
      }
    }
    state = applyEvent(state, ev);
    frames.push({ ms: ev.ms, event: k, final: true, label, state });
  });
  return frames;
}
