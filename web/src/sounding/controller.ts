/** Loads the sounding for the selected point and runs the network whenever the profile changes. */
import { manifestKey, soundingsOnly } from '../data/manifest';
import { useEffect } from 'react';
import { SoundingUnavailable, readSounding } from '../data/soundings';
import { predict } from '../model/ptypeModel';
import { useApp } from '../state/store';
import { ensureSoundingLogged, gestures } from '../recording/instrument';
import type { EditMeta } from '../recording/gesture';
import { recorder } from '../recording/recorder';
import type { Prediction } from '../model/evidential';
import { cloneProfile, type Profile } from './profile';

let loadGen = 0;
let predictGen = 0;

/** Resolves with the network's answer for `profile` (even if a newer run has replaced it on screen), or null. */
async function runModel(profile: Profile, isOriginal: boolean): Promise<Prediction | null> {
  const gen = ++predictGen;
  try {
    const prediction = await predict(profile);
    const s = useApp.getState();
    // A recording being played back supplies its own predictions.
    if (s.replay) return prediction;
    if (gen !== predictGen) {
      // An edit made before the network had answered for the forecast profile overtook this run. The
      // answer is still the original forecast's: the tick marks, Reset and the recorder need it.
      if (isOriginal && s.sounding.original === profile) s.setSounding({ originalPrediction: prediction });
      return prediction;
    }
    s.setSounding(isOriginal ? { prediction, originalPrediction: prediction, modelError: undefined } : { prediction, modelError: undefined });
    return prediction;
  } catch (err) {
    console.error(err);
    // Say why: on phones and tablets the usual cause is the tab running out of memory, which reads very
    // differently from a missing file.
    const reason = err instanceof Error ? err.message : String(err);
    if (gen === predictGen && !useApp.getState().replay) useApp.getState().setSounding({ modelError: `The model could not be loaded. (${reason.slice(0, 160)})` });
    return null;
  }
}

/** A handle was grabbed or nudged: the start of one edit, for the interaction recorder. */
export function beginEdit(meta: EditMeta) {
  const s = useApp.getState();
  if (!recorder.active || s.replay || !s.sounding.current) return;
  ensureSoundingLogged();
  gestures.begin(meta, s.sounding.current, { sigma: s.editSigma, lockRh: s.lockRh });
}

/**
 * Replace the working profile with an edited one and re-run the network. `delta` is how far the grabbed
 * level has moved (see recording/gesture.ts); it only matters to the recorder.
 */
export function applyEdit(profile: Profile, delta: number[] = []) {
  if (useApp.getState().replay) return;
  useApp.getState().setSounding({ current: profile });
  gestures.move(profile, delta, runModel(profile, false));
}

/** The handle was let go. */
export function endEdit() {
  gestures.end();
}

export function resetSounding() {
  const { sounding, replay } = useApp.getState();
  const { original, originalPrediction } = sounding;
  if (!original || replay) return;
  gestures.end();
  if (recorder.active) {
    ensureSoundingLogged();
    recorder.log({ type: 'reset', sounding_id: recorder.soundingId });
  }
  predictGen++;
  useApp.getState().setSounding({ current: cloneProfile(original), prediction: originalPrediction });
}

export function useSoundingLoader() {
  const point = useApp((s) => s.point);
  const init = useApp((s) => s.init);
  const fhour = useApp((s) => s.fhour);
  const manifest = useApp((s) => s.manifest);
  const soundingKey = manifestKey(manifest, init ? [{ init, fhour: 0 }] : [], soundingsOnly);

  useEffect(() => {
    const { setSounding, set } = useApp.getState();
    const gen = ++loadGen;
    // A recording being played back carries its own soundings.
    if (useApp.getState().replay) return;
    if (!point || !init) {
      set({ sounding: { status: 'idle' } });
      return;
    }
    const entry = manifest?.get(init);
    if (!entry) {
      // Soundings exist only for runs that have precipitation-type forecasts.
      set({ sounding: { status: manifest ? 'unavailable' : 'loading', message: manifest ? 'No sounding is stored for this run.' : undefined } });
      return;
    }
    // Closing a replay puts back the sounding from before it, edits and all. Its run, hour and point come
    // back in the same step, which starts this effect: there is nothing to load.
    const loadedFor = [init, fhour, point.lon, point.lat, soundingKey].join('|');
    const shown = useApp.getState().sounding;
    if (shown.status === 'ready' && shown.loadedFor === loadedFor) return;
    // Keep showing the previous profile while the next one loads (smoother when animating).
    setSounding({ status: 'loading', message: undefined });
    readSounding(entry, fhour, point.lon, point.lat)
      .then((res) => {
        if (gen !== loadGen || useApp.getState().replay) return;
        set({
          sounding: {
            status: 'ready',
            cell: { lon: res.lon, lat: res.lat },
            original: res.profile,
            current: cloneProfile(res.profile),
            loadedFor,
          },
        });
        void runModel(res.profile, true);
      })
      .catch((err) => {
        if (gen !== loadGen || useApp.getState().replay) return;
        if (!(err instanceof SoundingUnavailable)) console.error(err);
        set({
          sounding: {
            status: err instanceof SoundingUnavailable ? 'unavailable' : 'error',
            message: err instanceof SoundingUnavailable ? err.message : 'The sounding could not be loaded.',
          },
        });
      });
    // Not the index object: a run gaining an hour must not reload the sounding and drop the user's edits.
  }, [point, init, fhour, soundingKey]);
}
