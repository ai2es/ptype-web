/** Plays a recording back in the app by putting each of its frames into the app state. */
import { useApp, type AppState, type SoundingState } from '../state/store';
import type { MapViewFields } from './events';
import { currentMapView, jumpMapTo } from './instrument';
import { recorder, parseJsonl } from './recorder';
import { buildFrames, type ReplayFrame } from './replay';

/** What the app was showing before the replay, put back on exit. */
let before: Partial<AppState> | null = null;
/** Where the map was, which the store only knows once the map has been moved. */
let viewBefore: MapViewFields | null = null;

function soundingState(f: ReplayFrame): SoundingState {
  const so = f.state.sounding;
  if (!so) return f.state.point ? { status: 'loading' } : { status: 'idle' };
  return {
    status: 'ready',
    cell: so.cell ?? undefined,
    original: so.original,
    current: so.current,
    originalPrediction: so.originalPrediction,
    prediction: so.prediction,
    modelError: so.prediction ? undefined : 'No prediction was recorded for this profile.',
  };
}

function patchFor(f: ReplayFrame): Partial<AppState> {
  const { time, point, mapView, layers, editOption } = f.state;
  return {
    init: time.init,
    fhour: time.fhour,
    mode: time.mode,
    point,
    // A recording made before the map had moved has no view; keep the one on screen.
    ...(mapView ? { mapView } : {}),
    ...layers,
    ...editOption,
    sounding: soundingState(f),
  };
}

/** Show frame `index` of the recording being replayed. */
export function showFrame(index: number, more: Partial<NonNullable<AppState['replay']>> = {}): void {
  const { replay, set } = useApp.getState();
  if (!replay) return;
  const k = Math.max(0, Math.min(replay.frames.length - 1, Math.round(index)));
  set({ ...patchFor(replay.frames[k]), replay: { ...replay, ...more, index: k } });
}

/** Move to the previous or next event, passing over the in-between positions of a drag. */
export function stepEvent(direction: -1 | 1): void {
  const replay = useApp.getState().replay;
  if (!replay) return;
  let k = replay.index + direction;
  while (k > 0 && k < replay.frames.length - 1 && !replay.frames[k].final) k += direction;
  showFrame(k, { playing: false });
}

/** Start replaying the recording in `text` (the contents of a .jsonl file). Throws if it cannot be read. */
export function openReplay(name: string, text: string): void {
  if (recorder.active) throw new Error('Stop recording before opening a recording.');
  const frames = buildFrames(parseJsonl(text));
  if (frames.length === 0) throw new Error('The recording is empty.');
  const s = useApp.getState();
  if (!s.replay) {
    const { init, fhour, mode, point, mapView, activeFields, showPtype, showBourgouin, showUncertainty, maskToPrecip, ptypeOpacity, boundaries, basemap, editSigma, lockRh, sounding } = s;
    before = { init, fhour, mode, point, mapView, activeFields, showPtype, showBourgouin, showUncertainty, maskToPrecip, ptypeOpacity, boundaries, basemap, editSigma, lockRh, sounding };
    viewBefore = currentMapView();
  }
  s.set({ playing: false, replay: { name, frames, index: 0, playing: false, speed: 1 } });
  showFrame(0);
}

export function closeReplay(): void {
  const { set, replay } = useApp.getState();
  if (!replay) return;
  set({ ...(before ?? {}), replay: null });
  if (viewBefore) jumpMapTo(viewBefore);
  before = null;
  viewBefore = null;
}

/** Real-time gaps longer than this are cut short during playback: forecasters pause to think. */
export const MAX_GAP_MS = 1500;

/** How long to hold frame `index` before showing the next one. */
export function holdMs(frames: ReplayFrame[], index: number, speed: number): number {
  const next = frames[index + 1];
  if (!next) return 0;
  return Math.max(16, Math.min(MAX_GAP_MS, (next.ms - frames[index].ms) / speed));
}
