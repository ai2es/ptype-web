/**
 * Connects the recorder to the app: starts and stops a session, and writes an event whenever the time,
 * the map, the layers, the selected point, the edit options or the sounding change. Edits themselves are
 * reported by the sounding controller through `gestures`.
 */
import type { Profile } from '../sounding/profile';
import { profilesEqual } from '../sounding/profile';
import { useApp, type AppState } from '../state/store';
import { validIso } from '../time/trend';
import { CLASSES, type EditOptionFields, type FullProfile, type LayerFields, type TimeFields } from './events';
import { GestureLog, predictionFields, profileVars, statsFields } from './gesture';
import { recorder } from './recorder';

export const gestures = new GestureLog(recorder);

declare const __APP_VERSION__: string | undefined;

const LAYER_KEYS = ['activeFields', 'showPtype', 'showBourgouin', 'showUncertainty', 'maskToPrecip', 'ptypeOpacity', 'boundaries', 'places', 'basemap'] as const;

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
    places: { ...s.places },
    basemap: s.basemap,
  };
}

const editOption = (s: AppState): EditOptionFields => ({ editSigma: s.editSigma, lockRh: s.lockRh });

function fullProfile(p: Profile): FullProfile {
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return { heights: [...p.heights], p: p.p.map(r1), ...profileVars(p), ...(p.gridAngle === undefined ? {} : { gridAngle: p.gridAngle }) };
}

/** The original profile of the sounding already written to the file. */
let logged: Profile | undefined;

function logSounding(s: AppState): void {
  const so = s.sounding;
  if (!so.original) return;
  logged = so.original;
  gestures.end();
  recorder.soundingId++;
  const edited = so.current && !profilesEqual(so.current, so.original);
  recorder.log({
    type: 'sounding_load',
    sounding_id: recorder.soundingId,
    init: s.init,
    fhour: s.fhour,
    valid: s.init ? validIso(s.init, s.fhour) : null,
    point: s.point && { lon: Number(s.point.lon.toFixed(4)), lat: Number(s.point.lat.toFixed(4)) },
    cell: so.cell ? { lon: Number(so.cell.lon.toFixed(4)), lat: Number(so.cell.lat.toFixed(4)) } : null,
    profile: fullProfile(so.original),
    ...predictionFields(so.originalPrediction),
    stats: statsFields(so.original.t, so.original.heights),
    ...(edited && so.current ? { current: { after: profileVars(so.current), ...predictionFields(so.prediction) } } : {}),
  });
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
  recorder.start({
    app_version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    classes: CLASSES,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    user_agent: navigator.userAgent,
    time: timeFields(s),
    point: s.point,
    map_view: s.mapView,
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
    if (s.init !== prev.init || s.fhour !== prev.fhour || s.mode !== prev.mode) {
      recorder.log({ type: 'time', cause: s.playing ? 'play' : 'user', ...timeFields(s) });
    }
    if (s.mapView !== prev.mapView && s.mapView) recorder.log({ type: 'map_view', ...s.mapView });
    const changed = LAYER_KEYS.filter((k) => s[k] !== prev[k]);
    if (changed.length > 0) recorder.log({ type: 'layers', changed, ...layerFields(s) });
    if (s.point !== prev.point) {
      gestures.end();
      recorder.log({ type: 'point', point: s.point && { lon: Number(s.point.lon.toFixed(4)), lat: Number(s.point.lat.toFixed(4)) } });
    }
    if (s.editSigma !== prev.editSigma || s.lockRh !== prev.lockRh) recorder.log({ type: 'edit_option', ...editOption(s) });
    const so = s.sounding;
    // Written once the network has answered, so the original probabilities are on the same line.
    if (so.original && so.original !== logged && (so.originalPrediction || so.modelError)) logSounding(s);
  });
}

if (import.meta.env?.DEV && typeof window !== 'undefined') {
  // Handy in the browser console during development: __recorder.toJsonl()
  (window as unknown as { __recorder?: typeof recorder }).__recorder = recorder;
}
