/**
 * The recorder and the replay driven through the real app state, as the page does it: layer toggles, map
 * moves, a sounding, edits through the sounding controller, Reset, then the saved file played back into
 * the store. Only the network is replaced. What this cannot reach is the pointer handling inside the
 * skew-T and hodograph components (pixels to degrees), which needs a browser.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prediction } from '../model/evidential';
import { applyEdit, beginEdit, endEdit, resetSounding } from '../sounding/controller';
import { cloneProfile, editThermo, editWind, type Profile } from '../sounding/profile';
import { useApp } from '../state/store';
import type { EventOf, RecEvent } from './events';
import { syncUrl } from '../state/startup';
import { attachRecorder, setMapSource, startRecording, stopRecording } from './instrument';
import { parseJsonl, recorder } from './recorder';
import { closeReplay, openReplay, showFrame, stepEvent } from './replayControl';

// The field registry needs the map library, which only a browser loads; the address code only asks it for ids.
vi.mock('../fields/registry', () => ({ FIELD_BY_ID: new Map([['t2m', {}], ['mslp', {}], ['refc', {}]]) }));

// Stands in for the network: rain becomes likelier as the warmest level warms, and wind raises uncertainty.
vi.mock('../model/ptypeModel', () => ({
  predict: async (p: Profile): Promise<Prediction> => {
    const rain = Math.min(0.9, Math.max(0.05, 0.3 + Math.max(...p.t) / 10));
    return { probs: [rain, (1 - rain) / 2, (1 - rain) / 4, (1 - rain) / 4], u: 0.2 + 0.01 * Math.abs(p.u[2]) };
  },
}));

const heights = Array.from({ length: 21 }, (_, k) => k * 250);
const original: Profile = {
  heights,
  p: heights.map((z) => 1000 * Math.exp(-z / 8000)),
  t: heights.map((z) => 1 - z / 800),
  td: heights.map((z) => -1 - z / 700),
  u: heights.map((z) => 3 + z / 500),
  v: heights.map((z) => -4 + z / 900),
};

const INITIAL = useApp.getState();
const settle = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};
const app = () => useApp.getState();

/** The address bar. */
const location = { href: 'http://localhost/', pathname: '/', search: '' };

/** The map, as far as the recorder sees it. */
const map = { view: { lon: -96.5, lat: 41.5, zoom: 4.4 }, jumps: [] as { lon: number; lat: number; zoom: number }[] };

/** Put a sounding on screen the way the loader does: the profile first, the network's answer after. */
async function openSounding(point = { lon: -94.61, lat: 39.12 }) {
  app().setPoint(point);
  app().set({ sounding: { status: 'ready', cell: { lon: -94.6, lat: 39.13 }, original, current: cloneProfile(original) } });
  const { predict } = await import('../model/ptypeModel');
  const prediction = await predict(original);
  app().setSounding({ prediction, originalPrediction: prediction });
}

/** A drag as the skew-T or hodograph reports it: grab, a few moves measured from the start, let go. */
async function drag(meta: Parameters<typeof beginEdit>[0], edit: (start: Profile, fraction: number) => { profile: Profile; delta: number[] }) {
  const start = app().sounding.current!;
  beginEdit(meta);
  for (const f of [0.25, 0.5, 1]) {
    const { profile, delta } = edit(start, f);
    applyEdit(profile, delta);
  }
  endEdit();
  await settle();
}

const events = () => recorder.sorted();
const ofType = <T extends RecEvent['type']>(type: T) => events().filter((e): e is EventOf<T> => e.type === type);

beforeAll(() => {
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900, location, history: { replaceState: (_: unknown, __: string, url: string) => void (location.href = `http://localhost${url}`) } });
  attachRecorder();
});

beforeEach(() => {
  useApp.setState({ ...INITIAL, init: '2026-01-15T12:00Z', fhour: 6 }, true);
  map.view = { lon: -96.5, lat: 41.5, zoom: 4.4 };
  map.jumps = [];
  setMapSource({ view: () => map.view, jumpTo: (v) => void map.jumps.push(v) });
});

afterEach(() => {
  closeReplay();
  stopRecording();
});

describe('recording from the app state', () => {
  it('starts with where the app is, including a map that has not been moved', () => {
    expect(app().mapView).toBeNull();
    app().setPoint({ lon: -94.612345, lat: 39.123456 });
    startRecording();
    const start = events()[0] as EventOf<'session_start'>;
    expect(start).toMatchObject({
      type: 'session_start',
      time: { init: '2026-01-15T12:00Z', fhour: 6, valid: '2026-01-15T18:00Z', mode: 'run' },
      map_view: { lon: -96.5, lat: 41.5, zoom: 4.4 },
      point: { lon: -94.6123, lat: 39.1235 },
      layers: { showUncertainty: false, activeFields: ['t2m'], boundaries: { roads: true } },
      edit_option: { editSigma: 2, lockRh: false },
      viewport: { width: 1440, height: 900 },
    });
  });

  it('records nothing until Record is pressed, and nothing after Stop', async () => {
    app().set({ showUncertainty: true });
    expect(recorder.active).toBe(false);
    startRecording();
    stopRecording();
    const n = recorder.count;
    app().set({ showUncertainty: false });
    await openSounding();
    expect(recorder.count).toBe(n);
  });

  it('records each layer control by name, with the layers as they then stand', () => {
    startRecording();
    app().set({ showUncertainty: true });
    app().toggleField('mslp');
    app().set({ maskToPrecip: false });
    app().toggleBoundary('counties');
    app().set({ ptypeOpacity: 0.5 });
    app().set({ basemap: 'terrain' });
    app().set({ showUncertainty: false });
    const layers = ofType('layers');
    expect(layers.map((e) => e.changed)).toEqual([['showUncertainty'], ['activeFields'], ['maskToPrecip'], ['boundaries'], ['ptypeOpacity'], ['basemap'], ['showUncertainty']]);
    expect(layers.map((e) => e.showUncertainty)).toEqual([true, true, true, true, true, true, false]);
    expect(layers[1].activeFields).toEqual(['t2m', 'mslp']);
    expect(layers[3].boundaries.counties).toBe(true);
    expect(layers.at(-1)).toMatchObject({ maskToPrecip: false, ptypeOpacity: 0.5, basemap: 'terrain' });
    // Things that are not layers leave no layers event.
    app().set({ helpOpen: true });
    app().setLayerStatus('t2m', 'ok');
    expect(ofType('layers')).toHaveLength(7);
  });

  it('records time changes, map moves, clicks and edit options', () => {
    startRecording();
    app().setFhour(7);
    app().set({ playing: true });
    app().stepFhour(1);
    app().set({ playing: false });
    app().setMode('trend');
    app().set({ mapView: { lon: -100.47591, lat: 43.27721, zoom: 5.123 } });
    app().setPoint({ lon: -94.612345, lat: 39.123456 });
    app().set({ lockRh: true });
    app().set({ editSigma: 4 });
    app().setPoint(null);
    expect(ofType('time').map((e) => [e.fhour, e.cause, e.mode, e.valid])).toEqual([
      [7, 'user', 'run', '2026-01-15T19:00Z'],
      [8, 'play', 'run', '2026-01-15T20:00Z'],
      [8, 'user', 'trend', '2026-01-15T20:00Z'],
    ]);
    expect(ofType('map_view')).toMatchObject([{ lon: -100.4759, lat: 43.2772, zoom: 5.12 }]);
    expect(ofType('point').map((e) => e.point)).toEqual([{ lon: -94.6123, lat: 39.1235 }, null]);
    expect(ofType('edit_option')).toMatchObject([{ editSigma: 2, lockRh: true }, { editSigma: 4, lockRh: true }]);
  });

  it('records a sounding once, when the network has answered for it', async () => {
    startRecording();
    app().setPoint({ lon: -94.61, lat: 39.12 });
    app().set({ sounding: { status: 'ready', cell: { lon: -94.6, lat: 39.13 }, original, current: cloneProfile(original) } });
    expect(ofType('sounding_load')).toHaveLength(0);
    await openSounding();
    // Later changes to the same sounding (an edit, a new prediction) do not write it again.
    app().setSounding({ status: 'ready' });
    const loads = ofType('sounding_load');
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ sounding_id: 1, cause: 'click', init: '2026-01-15T12:00Z', fhour: 6, point: { lon: -94.61, lat: 39.12 }, cell: { lon: -94.6, lat: 39.13 } });
    expect(loads[0].profile.t).toHaveLength(21);
    expect(loads[0].probs!.rain).toBeCloseTo(0.4, 3);
    expect(loads[0].stats.surfaceTemp).toBe(1);
  });

  it('records a sounding that was already open, with its edits, when recording starts', async () => {
    await openSounding();
    applyEdit(editThermo(original, 't', 4, 2, { sigma: 0, lockRh: false }));
    await settle();
    startRecording();
    const load = ofType('sounding_load')[0];
    expect(load.cause).toBe('start');
    expect(load.profile.t[4]).toBeCloseTo(original.t[4], 3);
    expect(load.current!.after.t[4]).toBeCloseTo(original.t[4] + 2, 3);
    expect(load.current!.probs!.rain).toBeGreaterThan(load.probs!.rain);
  });

  it('records drags of temperature, dewpoint and wind, Keep RH, and Reset', async () => {
    startRecording();
    await openSounding();

    await drag({ source: 'skewt', var: 't', input: 'drag', level: 6 }, (s, f) => ({ profile: editThermo(s, 't', 6, 3 * f, { sigma: 2, lockRh: false }), delta: [3 * f] }));
    await drag({ source: 'skewt', var: 'td', input: 'drag', level: 18 }, (s, f) => ({ profile: editThermo(s, 'td', 18, -3 * f, { sigma: 2, lockRh: false }), delta: [-3 * f] }));
    app().set({ lockRh: true });
    await drag({ source: 'skewt', var: 'td', input: 'drag', level: 18 }, (s, f) => ({ profile: editThermo(s, 'td', 18, 2 * f, { sigma: 2, lockRh: true }), delta: [2 * f] }));
    await drag({ source: 'hodograph', var: 'wind', input: 'drag', level: 4 }, (s, f) => ({ profile: editWind(s, 4, 10 * f, 8 * f, { sigma: 2, lockRh: true }), delta: [10 * f, 8 * f] }));
    const beforeReset = app().sounding.current!;
    resetSounding();
    expect(app().sounding.current!.t).toEqual(original.t);
    await drag({ source: 'skewt', var: 't', input: 'drag', level: 6 }, (s, f) => ({ profile: editThermo(s, 't', 6, -2 * f, { sigma: 2, lockRh: true }), delta: [-2 * f] }));

    expect(events().map((e) => e.type)).toEqual(['session_start', 'point', 'sounding_load', 'edit', 'edit', 'edit_option', 'edit', 'edit', 'reset', 'edit']);
    const edits = ofType('edit');
    const moved = (a: number[], b: number[]) => Math.max(...a.map((x, k) => Math.abs(x - b[k])));
    const orig = ofType('sounding_load')[0].profile;

    expect(edits[0]).toMatchObject({ edit_id: 1, sounding_id: 1, source: 'skewt', var: 't', level: 6, height_m: 1500, sigma: 2, lock_rh: false, delta: { t: 3 } });
    expect(moved(edits[0].after.t, orig.t)).toBeCloseTo(3, 3);
    expect(moved(edits[0].after.td, orig.td)).toBe(0);
    expect(edits[0].probs!.rain).toBeGreaterThan(ofType('sounding_load')[0].probs!.rain);

    expect(edits[1]).toMatchObject({ var: 'td', level: 18, height_m: 4500, lock_rh: false, delta: { td: -3 } });
    expect(moved(edits[1].after.t, edits[0].after.t)).toBe(0);

    // Keep RH: dragging dewpoint moves temperature too.
    expect(edits[2]).toMatchObject({ var: 'td', lock_rh: true, delta: { td: 2 } });
    expect(moved(edits[2].after.t, edits[1].after.t)).toBeGreaterThan(1);

    expect(edits[3]).toMatchObject({ source: 'hodograph', var: 'wind', level: 4, height_m: 1000, delta: { u: 10, v: 8 } });
    expect(moved(edits[3].after.t, edits[2].after.t)).toBe(0);
    expect(moved(edits[3].after.u, orig.u)).toBeCloseTo(10, 3);
    expect(edits[3].after.u[4]).toBeCloseTo(beforeReset.u[4], 3);
    expect(edits[3].uncertainty).toBeGreaterThan(edits[2].uncertainty!);

    // After Reset the next edit is measured from the forecast again: the wind change is gone.
    expect(ofType('reset')).toMatchObject([{ sounding_id: 1 }]);
    expect(moved(edits[4].after.u, orig.u)).toBe(0);
    expect(moved(edits[4].after.t, orig.t)).toBeCloseTo(2, 3);
    // Every drag ends its path on the final position.
    for (const e of edits) expect(e.path.at(-1)!.slice(1)).toEqual(Object.values(e.delta));
  });

  it('numbers soundings, so edits can be tied to the one they were made on', async () => {
    startRecording();
    await openSounding();
    await drag({ source: 'skewt', var: 't', input: 'drag', level: 0 }, (s) => ({ profile: editThermo(s, 't', 0, 1, { sigma: 0, lockRh: false }), delta: [1] }));
    // A new forecast hour brings a new profile.
    app().setFhour(7);
    const next = { ...cloneProfile(original), t: original.t.map((t) => t - 1) };
    app().set({ sounding: { status: 'ready', cell: { lon: -94.6, lat: 39.13 }, original: next, current: cloneProfile(next) } });
    app().setSounding({ prediction: { probs: [0.25, 0.25, 0.25, 0.25], u: 0.5 }, originalPrediction: { probs: [0.25, 0.25, 0.25, 0.25], u: 0.5 } });
    await drag({ source: 'skewt', var: 't', input: 'drag', level: 0 }, (s) => ({ profile: editThermo(s, 't', 0, 1, { sigma: 0, lockRh: false }), delta: [1] }));
    expect(ofType('sounding_load').map((e) => [e.sounding_id, e.fhour, e.cause])).toEqual([[1, 6, 'click'], [2, 7, 'time']]);
    expect(ofType('edit').map((e) => [e.edit_id, e.sounding_id])).toEqual([[1, 1], [2, 2]]);
  });
});

describe('what the analysis counts', () => {
  const nextHour = (fhour: number, rain: number) => {
    app().setFhour(fhour);
    const profile = { ...cloneProfile(original), t: original.t.map((t) => t - fhour / 10) };
    app().set({ sounding: { status: 'ready', cell: { lon: -94.6, lat: 39.13 }, original: profile, current: cloneProfile(profile) } });
    const prediction = { probs: [rain, 1 - rain, 0, 0], u: 0.3 };
    app().setSounding({ prediction, originalPrediction: prediction });
  };

  it('does not count the animation as opening a sounding every hour', async () => {
    startRecording();
    await openSounding();
    app().set({ playing: true });
    for (const h of [7, 8, 9, 10]) nextHour(h, h / 20);
    expect(ofType('time').map((e) => [e.fhour, e.cause])).toEqual([[7, 'play'], [8, 'play'], [9, 'play'], [10, 'play']]);
    // Nothing was opened by the forecaster while it played.
    expect(ofType('sounding_load')).toHaveLength(1);
    // The sounding it stopped on is the one they are now looking at.
    app().set({ playing: false });
    expect(ofType('sounding_load').map((e) => [e.sounding_id, e.fhour, e.cause, e.probs!.rain])).toEqual([[1, 6, 'click', 0.4], [2, 10, 'play', 0.5]]);
    // Stepping by hand is the forecaster's doing.
    nextHour(11, 0.6);
    expect(ofType('sounding_load').at(-1)).toMatchObject({ sounding_id: 3, fhour: 11, cause: 'time' });
  });

  it('writes a sounding edited while the animation runs, so the edit has something to belong to', async () => {
    startRecording();
    await openSounding();
    app().set({ playing: true });
    nextHour(7, 0.35);
    await drag({ source: 'skewt', var: 't', input: 'drag', level: 0 }, (s) => ({ profile: editThermo(s, 't', 0, 1, { sigma: 0, lockRh: false }), delta: [1] }));
    expect(ofType('sounding_load').map((e) => [e.sounding_id, e.fhour, e.cause])).toEqual([[1, 6, 'click'], [2, 7, 'play']]);
    expect(ofType('edit')).toMatchObject([{ sounding_id: 2 }]);
  });

  it('keeps the original probabilities when a handle is grabbed before the network has answered', async () => {
    startRecording();
    app().setPoint({ lon: -94.61, lat: 39.12 });
    app().set({ sounding: { status: 'ready', cell: { lon: -94.6, lat: 39.13 }, original, current: cloneProfile(original) } });
    // Grabbed at once: the sounding has to be written now, without probabilities.
    beginEdit({ source: 'skewt', var: 't', input: 'drag', level: 6 });
    expect(ofType('sounding_load')).toMatchObject([{ sounding_id: 1, probs: null, uncertainty: null }]);
    applyEdit(editThermo(original, 't', 6, 3, { sigma: 2, lockRh: false }), [3]);
    // The network's answer for the forecast profile arrives while the handle is still held.
    app().setSounding({ originalPrediction: { probs: [0.4, 0.3, 0.15, 0.15], u: 0.25 } });
    endEdit();
    await settle();
    const loads = ofType('sounding_load');
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ seq: 2, probs: { rain: 0.4, snow: 0.3 }, uncertainty: 0.25 });
    expect(events().map((e) => e.type)).toEqual(['session_start', 'point', 'sounding_load', 'edit']);
    // And it is in the backup, not only in memory.
    const items = new Map<string, string>();
    recorder.persist({ length: 0, key: () => null, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k) });
    expect([...items.values()][0]).toContain('\\"rain\\":0.4');
  });

  it('writes arrow-key nudges before whatever is done next', async () => {
    vi.useFakeTimers();
    try {
      startRecording();
      await openSounding();
      for (let k = 0; k < 2; k++) {
        beginEdit({ source: 'skewt', var: 't', input: 'key', level: 0 });
        // As the skew-T reports a key press: begin and the change; the run ends itself when the keys stop.
        applyEdit(editThermo(app().sounding.current!, 't', 0, 0.5, { sigma: 0, lockRh: false }), [0.5]);
      }
      // Within the second in which another key press would have joined the run.
      vi.advanceTimersByTime(300);
      app().set({ showUncertainty: true });
      await settle();
      const order = events().map((e) => e.type);
      expect(order.slice(-2)).toEqual(['edit', 'layers']);
      const edit = ofType('edit')[0];
      const layers = ofType('layers')[0];
      expect(edit).toMatchObject({ input: 'key', delta: { t: 1 } });
      expect(edit.seq).toBeLessThan(layers.seq);
      // The edit is timed at its last key press, not at the toggle that closed it.
      expect(edit.ms).toBeLessThanOrEqual(layers.ms - 300);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('replaying into the app state', () => {
  /** A session with one of everything, saved as the file would be. */
  async function recordSession(): Promise<string> {
    startRecording();
    app().set({ showUncertainty: true });
    await openSounding();
    await drag({ source: 'skewt', var: 't', input: 'drag', level: 6 }, (s, f) => ({ profile: editThermo(s, 't', 6, 3 * f, { sigma: 2, lockRh: false }), delta: [3 * f] }));
    app().set({ lockRh: true });
    await drag({ source: 'hodograph', var: 'wind', input: 'drag', level: 4 }, (s, f) => ({ profile: editWind(s, 4, 10 * f, 8 * f, { sigma: 2, lockRh: true }), delta: [10 * f, 8 * f] }));
    app().set({ mapView: { lon: -100.5, lat: 43.3, zoom: 6 } });
    app().toggleField('mslp');
    resetSounding();
    app().setFhour(9);
    app().set({ showUncertainty: false });
    stopRecording();
    return recorder.toJsonl();
  }

  it('shows each event of the file in the store, in order', async () => {
    const text = await recordSession();
    const file = parseJsonl(text);
    // Somewhere else entirely before the replay is opened.
    useApp.setState({ ...INITIAL, init: '2026-02-01T00:00Z', fhour: 3, showUncertainty: false, activeFields: ['refc'] }, true);
    openReplay('session.jsonl', text);
    expect(app().replay).toMatchObject({ name: 'session.jsonl', index: 0, playing: false });
    expect(app()).toMatchObject({ init: '2026-01-15T12:00Z', fhour: 6, showUncertainty: false, activeFields: ['t2m'], sounding: { status: 'idle' } });

    const seen: string[] = [];
    for (let k = 1; k < file.length; k++) {
      stepEvent(1);
      const s = app();
      const ev = file[s.replay!.frames[s.replay!.index].event];
      expect(ev).toBe(file[k]);
      seen.push(ev.type);
      if (ev.type === 'layers') expect(s.showUncertainty).toBe(ev.showUncertainty);
      if (ev.type === 'layers') expect(s.activeFields).toEqual(ev.activeFields);
      if (ev.type === 'point') expect(s.sounding.status).toBe('loading');
      if (ev.type === 'sounding_load') expect(s.sounding).toMatchObject({ status: 'ready', cell: ev.cell, current: { t: ev.profile.t } });
      if (ev.type === 'edit') {
        expect(s.sounding.current).toMatchObject(ev.after);
        expect(s.sounding.prediction!.probs[0]).toBe(ev.probs!.rain);
        expect(s.sounding.original!.t).toEqual(file.find((e) => e.type === 'sounding_load')!.profile.t);
      }
      if (ev.type === 'edit_option') expect(s.lockRh).toBe(ev.lockRh);
      if (ev.type === 'map_view') expect(s.mapView).toEqual({ lon: ev.lon, lat: ev.lat, zoom: ev.zoom });
      if (ev.type === 'reset') expect(s.sounding.current).toBe(s.sounding.original);
      if (ev.type === 'time') expect(s.fhour).toBe(ev.fhour);
    }
    expect(seen).toEqual(file.slice(1).map((e) => e.type));
    expect(app()).toMatchObject({ fhour: 9, showUncertainty: false, activeFields: ['t2m', 'mslp'], lockRh: true });
    // Stepping back shows the earlier state again.
    stepEvent(-1);
    expect(app().showUncertainty).toBe(false);
    stepEvent(-1);
    expect(app()).toMatchObject({ fhour: 9, showUncertainty: true });
  });

  it('passes through the in-between positions of a drag', async () => {
    const text = await recordSession();
    openReplay('session.jsonl', text);
    const { frames } = app().replay!;
    const file = parseJsonl(text);
    const first = file.findIndex((e) => e.type === 'edit');
    const during = frames.map((f, k) => ({ f, k })).filter(({ f }) => f.event === first);
    expect(during.length).toBeGreaterThan(1);
    const t6: number[] = [];
    for (const { k } of during) {
      showFrame(k);
      t6.push(app().sounding.current!.t[6]);
    }
    for (let k = 1; k < t6.length; k++) expect(t6[k]).toBeGreaterThan(t6[k - 1]);
    expect(t6.at(-1)).toBe((file[first] as EventOf<'edit'>).after.t[6]);
  });

  it('leaves the live app alone while open, and puts it back when closed', async () => {
    const text = await recordSession();
    const live = { init: '2026-02-01T00:00Z', fhour: 3, showUncertainty: false, activeFields: ['refc'], lockRh: false, mapView: null };
    useApp.setState({ ...INITIAL, ...live }, true);
    map.view = { lon: -90, lat: 38, zoom: 5.5 };

    openReplay('session.jsonl', text);
    showFrame(app().replay!.frames.length - 1);
    expect(app()).toMatchObject({ fhour: 9, lockRh: true });
    // Edits, Reset and recording do nothing during a replay.
    const shown = app().sounding.current;
    applyEdit(editThermo(original, 't', 0, 5, { sigma: 0, lockRh: false }));
    resetSounding();
    startRecording();
    expect(app().sounding.current).toBe(shown);
    expect(recorder.active).toBe(false);

    closeReplay();
    expect(app().replay).toBeNull();
    expect(app()).toMatchObject(live);
    // The map goes back to where it was, without the store gaining a view that a link would then carry.
    expect(map.jumps.at(-1)).toEqual({ lon: -90, lat: 38, zoom: 5.5 });
  });

  it('leaves the address alone, so a reload or a copied link goes back to the view from before', async () => {
    const text = await recordSession();
    useApp.setState({ ...INITIAL, init: '2026-02-01T00:00Z', fhour: 3, activeFields: ['refc'] }, true);
    const own = syncUrl();
    expect(own).toContain('init=2026-02-01T00:00Z&fh=3');
    openReplay('session.jsonl', text);
    showFrame(app().replay!.frames.length - 1);
    expect(app()).toMatchObject({ init: '2026-01-15T12:00Z', fhour: 9 });
    // Copy link during playback.
    expect(syncUrl()).toBe(own);
    expect(location.href).toBe(own);
    closeReplay();
    expect(syncUrl()).toBe(own);
  });

  it('refuses a file that is not a recording, and to open one while recording', async () => {
    const text = await recordSession();
    expect(() => openReplay('notes.txt', 'hello\n')).toThrow(/Line 1/);
    expect(() => openReplay('empty.jsonl', '')).toThrow(/not a recording/);
    expect(app().replay).toBeNull();
    startRecording();
    expect(() => openReplay('session.jsonl', text)).toThrow(/Stop recording/);
  });
});
