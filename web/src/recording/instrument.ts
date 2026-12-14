/**
 * Connects the recorder to the app: starts and stops a session, and writes an event whenever the time,
 * the map, the layers, the selected point, the edit options or the sounding change. Edits themselves are
 * reported by the sounding controller through `gestures`.
 */
import type { Profile } from '../sounding/profile';
import { profilesEqual } from '../sounding/profile';
import { useApp, type AppState } from '../state/store';
import { validIso } from '../time/trend';
import { CLASSES, type EditOptionFields, type FullProfile, type LayerFields, type LonLat, type MapViewFields, type SoundingCause, type TimeFields } from './events';
import { GestureLog, predictionFields, profileVars, statsFields } from './gesture';
import { recorder } from './recorder';

export const gestures = new GestureLog(recorder);

declare const __APP_VERSION__: string | undefined;

/**
 * The map itself, as far as the recorder needs it. The store's `mapView` is null until someone moves the map
 * (so that links to the default view stay short), which is no use for saying where a session started.
 */
let mapSource: { view(): MapViewFields; jumpTo(view: MapViewFields): void } | null = null;

export function setMapSource(source: typeof mapSource): void {
  mapSource = source;
}

const roundView = (v: MapViewFields): MapViewFields => ({ lon: Number(v.lon.toFixed(4)), lat: Number(v.lat.toFixed(4)), zoom: Number(v.zoom.toFixed(2)) });

/** The view on screen now, whether or not the map has been moved. */
export function currentMapView(): MapViewFields | null {
  const v = mapSource?.view() ?? useApp.getState().mapView;
  return v ? roundView(v) : null;
}

export function jumpMapTo(view: MapViewFields): void {
  mapSource?.jumpTo(view);
}

const LAYER_KEYS = ['activeFields', 'showPtype', 'showBourgouin', 'showUncertainty', 'maskToPrecip', 'ptypeOpacity', 'boundaries', 'basemap'] as const;

function timeFields(s: AppState): TimeFields {
  return { init: s.init, fhour: s.fhour, valid: s.init ? validIso(s.init, s.fhour) : null, mode: s.mode };
}

function layerFields(s: AppState): LayerFields {
  return {
    activeFields: [...s.activeFields],
    showPtype: s.showPtype,
    showBourgouin: s.showBourgouin,
    showUncertainty: s.showUncertainty,
    maskToPrecip: s.maskToPrecip,
    ptypeOpacity: s.ptypeOpacity,
    boundaries: { ...s.boundaries },
    basemap: s.basemap,
  };
}

const editOption = (s: AppState): EditOptionFields => ({ editSigma: s.editSigma, lockRh: s.lockRh });

function fullProfile(p: Profile): FullProfile {
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return { heights: [...p.heights], p: p.p.map(r1), ...profileVars(p), ...(p.gridAngle === undefined ? {} : { gridAngle: p.gridAngle }) };
}

const roundPoint = (p: LonLat | null): LonLat | null => p && { lon: Number(p.lon.toFixed(4)), lat: Number(p.lat.toFixed(4)) };

/** The original profile of the sounding already written to the file. */
let logged: Profile | undefined;
/** Why the next sounding to arrive was loaded. */
let cause: SoundingCause = 'start';
/** A sounding written before the network had answered for it: its line is completed when the answer comes. */
let awaiting: { seq: number; original: Profile } | null = null;

function logSounding(s: AppState): void {
  const so = s.sounding;
  if (!so.original) return;
  logged = so.original;
  gestures.end();
  recorder.soundingId++;
  const edited = so.current && !profilesEqual(so.current, so.original);
  const seq = recorder.log({
    type: 'sounding_load',
    sounding_id: recorder.soundingId,
    cause,
    init: s.init,
    fhour: s.fhour,
    valid: s.init ? validIso(s.init, s.fhour) : null,
    point: roundPoint(s.point),
    cell: roundPoint(so.cell ?? null),
    profile: fullProfile(so.original),
    ...predictionFields(so.originalPrediction),
    stats: statsFields(so.original.t, so.original.heights),
    ...(edited && so.current ? { current: { after: profileVars(so.current), ...predictionFields(so.prediction) } } : {}),
  });
  awaiting = so.originalPrediction || so.modelError ? null : { seq, original: so.original };
  cause = 'refresh';
}

/**
 * Make sure the sounding on screen is in the file. Called before an edit is recorded, in case the
 * forecaster starts dragging before the network has answered for the original profile.
 */
export function ensureSoundingLogged(): void {
  const s = useApp.getState();
  if (recorder.active && s.sounding.original && s.sounding.original !== logged) logSounding(s);
}

export function startRecording(): void {
  const s = useApp.getState();
  if (recorder.active || s.replay) return;
  logged = undefined;
  awaiting = null;
  cause = 'start';
  recorder.start({
    app_version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    classes: CLASSES,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    user_agent: navigator.userAgent,
    time: timeFields(s),
    point: roundPoint(s.point),
    map_view: currentMapView(),
    layers: layerFields(s),
    edit_option: editOption(s),
  });
  if (s.sounding.original) logSounding(s);
}

export function stopRecording(): void {
  recorder.stop();
}

let attached = false;

/** Watch the app state for the rest of the page's life. Costs one comparison per change while not recording. */
export function attachRecorder(): void {
  if (attached) return;
  attached = true;
  useApp.subscribe((s, prev) => {
    if (!recorder.active || s.replay) return;
    const timeChanged = s.init !== prev.init || s.fhour !== prev.fhour || s.mode !== prev.mode;
    const viewChanged = s.mapView !== prev.mapView && !!s.mapView;
    const changed = LAYER_KEYS.filter((k) => s[k] !== prev[k]);
    const pointChanged = s.point !== prev.point;
    const optionChanged = s.editSigma !== prev.editSigma || s.lockRh !== prev.lockRh;
    // Arrow-key nudges still waiting for another press are written first: they came first.
    if (timeChanged || viewChanged || changed.length > 0 || pointChanged || optionChanged) gestures.settle();

    if (timeChanged) {
      recorder.log({ type: 'time', cause: s.playing ? 'play' : 'user', ...timeFields(s) });
      cause = s.playing ? 'play' : 'time';
    }
    if (viewChanged && s.mapView) recorder.log({ type: 'map_view', ...roundView(s.mapView) });
    if (changed.length > 0) recorder.log({ type: 'layers', changed, ...layerFields(s) });
    if (pointChanged) {
      gestures.end();
      recorder.log({ type: 'point', point: roundPoint(s.point) });
      cause = 'click';
    }
    if (optionChanged) recorder.log({ type: 'edit_option', ...editOption(s) });

    const so = s.sounding;
    if (awaiting && so.original === awaiting.original && (so.originalPrediction || so.modelError)) {
      // The sounding was written when a handle was grabbed, before the network had answered for it.
      recorder.amend(awaiting.seq, predictionFields(so.originalPrediction));
      awaiting = null;
    }
    // Written once the network has answered, so the original probabilities are on the same line. While the
    // animation runs the soundings passing by are not written (the `time` events say what was shown); the
    // one it stops on is, as is one that is edited meanwhile (ensureSoundingLogged).
    if (so.original && so.original !== logged && (so.originalPrediction || so.modelError) && !s.playing) logSounding(s);
  });
}

if (import.meta.env?.DEV && typeof window !== 'undefined') {
  // Handy in the browser console during development: __recorder.toJsonl()
  (window as unknown as { __recorder?: typeof recorder }).__recorder = recorder;
}
