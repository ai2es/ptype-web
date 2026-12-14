import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prediction } from '../model/evidential';
import { editThermo, editWind, type Profile } from '../sounding/profile';
import type { EventOf, RecEvent } from './events';
import { GestureLog, KEY_IDLE_MS, predictionFields, profileVars, statsFields } from './gesture';
import { Recorder, STORAGE_KEY, clearSavedRecording, parseJsonl, savedRecording, type Clock } from './recorder';
import { applyEvent, buildFrames, initialState, partialEdit } from './replay';

/** A made-up recording, also read by tools/test_ptype_recording.py. Rewrite it with WRITE_FIXTURE=1. */
const FIXTURE = new URL('../testdata/recording.jsonl', import.meta.url);

const heights = Array.from({ length: 21 }, (_, k) => k * 250);
const profile: Profile = {
  heights,
  p: heights.map((z) => 1000 * Math.exp(-z / 8000)),
  // A warm nose near 1.5 km over a cold surface layer.
  t: heights.map((z) => -2 + 5 * Math.exp(-(((z - 1500) / 700) ** 2)) - z / 1000),
  td: heights.map((z) => -4 + 4 * Math.exp(-(((z - 1500) / 700) ** 2)) - z / 900),
  u: heights.map((z) => 2 + z / 400),
  v: heights.map((z) => 6 - z / 1000),
};

/** Stands in for the network: something that changes with the profile. */
const fakePredict = (p: Profile): Prediction => {
  const warm = Math.max(...p.t);
  const rain = Math.min(0.9, Math.max(0.02, 0.1 + warm / 10));
  return { probs: [rain, (1 - rain) * 0.5, (1 - rain) * 0.3, (1 - rain) * 0.2], u: 0.25 + 0.01 * Math.abs(p.u[0]) };
};

function fakeClock(): Clock & { advance(ms: number): void } {
  let now = 0;
  const epoch = Date.UTC(2026, 0, 15, 18, 0, 0);
  return { now: () => now, wall: () => new Date(epoch + now), advance: (ms) => (now += ms) };
}

const settle = async () => {
  for (let k = 0; k < 5; k++) await Promise.resolve();
};

const START = {
  app_version: 'test',
  classes: ['rain', 'snow', 'icep', 'frzr'],
  viewport: { width: 1440, height: 900 },
  user_agent: 'vitest',
  time: { init: '2026-01-15T12:00Z', fhour: 6, valid: '2026-01-15T18:00Z', mode: 'run' as const },
  point: null,
  map_view: { lon: -96.5, lat: 41.5, zoom: 4.4 },
  layers: {
    activeFields: ['t2m'],
    showPtype: true,
    showBourgouin: false,
    showUncertainty: false,
    maskToPrecip: true,
    ptypeOpacity: 0.85,
    boundaries: { states: true, counties: false, cwas: false, highways: true, cities: true },
    places: { districts: false, publicSchools: false, privateSchools: false },
    basemap: 'plain' as const,
  },
  edit_option: { editSigma: 2, lockRh: false },
};

/** Record a short session the way the app would: a sounding, three drags, a reset, key presses. */
async function session() {
  const clock = fakeClock();
  const rec = new Recorder(clock);
  const gestures = new GestureLog(rec, clock);
  rec.start(START, 'abc123');

  clock.advance(4000);
  rec.log({ type: 'map_view', lon: -94.2, lat: 39.1, zoom: 6.5 });
  clock.advance(2500);
  rec.log({ type: 'layers', changed: ['showUncertainty'], ...START.layers, showUncertainty: true });
  clock.advance(3000);
  rec.log({ type: 'point', point: { lon: -94.61, lat: 39.12 } });
  clock.advance(400);
  rec.soundingId++;
  rec.log({
    type: 'sounding_load',
    sounding_id: rec.soundingId,
    init: START.time.init,
    fhour: 6,
    valid: START.time.valid,
    point: { lon: -94.61, lat: 39.12 },
    cell: { lon: -94.6, lat: 39.13 },
    profile: { heights, p: profile.p.map((x) => Math.round(x * 10) / 10), ...profileVars(profile) },
    ...predictionFields(fakePredict(profile)),
    stats: statsFields(profile.t, heights),
  });

  let current = profile;
  const drag = (run: (start: Profile, f: number) => { next: Profile; delta: number[] }, meta: Parameters<GestureLog['begin']>[0], settings = { sigma: 2, lockRh: false }) => {
    const start = current;
    gestures.begin(meta, start, settings);
    for (let step = 1; step <= 8; step++) {
      clock.advance(30);
      const { next, delta } = run(start, step / 8);
      current = next;
      gestures.move(next, delta, Promise.resolve(fakePredict(next)));
    }
    clock.advance(20);
    gestures.end();
  };

  // Warm the nose by 2 deg C at 1.5 km.
  clock.advance(6000);
  drag((s, f) => ({ next: editThermo(s, 't', 6, 2 * f, { sigma: 2, lockRh: false }), delta: [2 * f] }), { source: 'skewt', var: 't', input: 'drag', level: 6 });
  await settle();

  // Moisten the surface with relative humidity held.
  clock.advance(5000);
  rec.log({ type: 'edit_option', editSigma: 1, lockRh: true });
  clock.advance(1500);
  drag((s, f) => ({ next: editThermo(s, 'td', 0, 1.5 * f, { sigma: 1, lockRh: true }), delta: [1.5 * f] }), { source: 'skewt', var: 'td', input: 'drag', level: 0 }, { sigma: 1, lockRh: true });
  // The forecaster moves on before the network has answered: the event that follows is written first.
  clock.advance(700);
  rec.log({ type: 'time', cause: 'user', init: START.time.init, fhour: 6, valid: START.time.valid, mode: 'trend' });
  await settle();

  // Back the low-level wind.
  clock.advance(8000);
  drag((s, f) => ({ next: editWind(s, 2, -3 * f, 4 * f, { sigma: 1, lockRh: true }), delta: [-3 * f, 4 * f] }), { source: 'hodograph', var: 'wind', input: 'drag', level: 2 }, { sigma: 1, lockRh: true });
  await settle();

  clock.advance(9000);
  rec.log({ type: 'reset', sounding_id: rec.soundingId });
  current = profile;

  // Three presses of the left arrow on the surface temperature, then a pause.
  clock.advance(4000);
  for (let k = 0; k < 3; k++) {
    gestures.begin({ source: 'skewt', var: 't', input: 'key', level: 0 }, current, { sigma: 1, lockRh: true });
    current = editThermo(current, 't', 0, -0.5, { sigma: 1, lockRh: true });
    gestures.move(current, [-0.5], Promise.resolve(fakePredict(current)));
    clock.advance(300);
    vi.advanceTimersByTime(300);
  }
  clock.advance(KEY_IDLE_MS);
  vi.advanceTimersByTime(KEY_IDLE_MS);
  await settle();

  clock.advance(3000);
  rec.stop();
  return { rec, final: current };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('recorder', () => {
  it('writes events in the order they happened, even when an edit is logged late', async () => {
    const { rec } = await session();
    const events = rec.sorted();
    expect(events.map((e) => e.seq)).toEqual(events.map((_, k) => k));
    expect(events.map((e) => e.type)).toEqual([
      'session_start', 'map_view', 'layers', 'point', 'sounding_load', 'edit', 'edit_option', 'edit', 'time', 'edit', 'reset', 'edit', 'session_stop',
    ]);
    for (let k = 1; k < events.length; k++) expect(events[k].ms).toBeGreaterThanOrEqual(events[k - 1].ms);
    expect(rec.filename).toBe('ptype-rec_20260115T180000Z_abc123.jsonl');
    expect(events.at(-1)).toMatchObject({ type: 'session_stop', n_events: events.length });
  });

  it('describes each edit: what was moved, where, how far and what the network then said', async () => {
    const { rec } = await session();
    const edits = rec.sorted().filter((e): e is EventOf<'edit'> => e.type === 'edit');
    expect(edits.map((e) => e.edit_id)).toEqual([1, 2, 3, 4]);
    expect(edits[0]).toMatchObject({ source: 'skewt', var: 't', input: 'drag', level: 6, height_m: 1500, sigma: 2, lock_rh: false, delta: { t: 2 }, sounding_id: 1 });
    expect(edits[1]).toMatchObject({ var: 'td', level: 0, sigma: 1, lock_rh: true, delta: { td: 1.5 } });
    expect(edits[2]).toMatchObject({ source: 'hodograph', var: 'wind', level: 2, delta: { u: -3, v: 4 } });
    expect(edits[0].duration_ms).toBe(260);
    // Sampled at no more than 20 Hz, and always ending on the final position.
    expect(edits[0].path.length).toBeLessThan(8);
    expect(edits[0].path.at(-1)).toEqual([260, 2]);
    expect(edits[0].probs?.rain).toBeGreaterThan(0);
    expect(edits[0].uncertainty).toBeGreaterThan(0);
  });

  it('merges a run of key presses on one handle into one edit', async () => {
    const { rec } = await session();
    const keyed = rec.sorted().filter((e): e is EventOf<'edit'> => e.type === 'edit' && e.input === 'key');
    expect(keyed).toHaveLength(1);
    expect(keyed[0].delta).toEqual({ t: -1.5 });
    expect(keyed[0].path.map((s) => s[1])).toEqual([-0.5, -1, -1.5]);
  });

  it('writes an edit without a prediction if recording stops before the network answers', () => {
    const clock = fakeClock();
    const rec = new Recorder(clock);
    const gestures = new GestureLog(rec, clock);
    rec.start(START, 'abc123');
    gestures.begin({ source: 'skewt', var: 't', input: 'drag', level: 3 }, profile, { sigma: 0, lockRh: false });
    gestures.move(editThermo(profile, 't', 3, 1, { sigma: 0, lockRh: false }), [1], new Promise(() => {}));
    rec.stop();
    expect(rec.sorted().map((e) => e.type)).toEqual(['session_start', 'edit', 'session_stop']);
    expect(rec.sorted()[1]).toMatchObject({ probs: null, uncertainty: null, delta: { t: 1 } });
  });

  it('does not count a handle that was pressed and released without moving', () => {
    const clock = fakeClock();
    const rec = new Recorder(clock);
    const gestures = new GestureLog(rec, clock);
    rec.start(START, 'abc123');
    gestures.begin({ source: 'skewt', var: 't', input: 'drag', level: 3 }, profile, { sigma: 0, lockRh: false });
    gestures.end();
    expect(rec.count).toBe(1);
  });

  it('survives a round trip through JSON Lines', async () => {
    const { rec } = await session();
    expect(parseJsonl(rec.toJsonl())).toEqual(JSON.parse(JSON.stringify(rec.sorted())));
    expect(() => parseJsonl('{"seq":0,"type":"time"}\n')).toThrow(/session_start/);
    expect(() => parseJsonl('not json\n')).toThrow(/Line 1/);
  });

  it('backs an unfinished recording up and hands it back after a reload', () => {
    const items = new Map<string, string>();
    const store = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
    const rec = new Recorder(fakeClock());
    expect(savedRecording(store)).toBeNull();
    rec.start(START, 'abc123');
    rec.log({ type: 'point', point: { lon: -100, lat: 40 } });
    rec.persist(store);
    const saved = savedRecording(store);
    expect(saved?.filename).toBe(rec.filename);
    expect(parseJsonl(saved!.jsonl).map((e) => e.type)).toEqual(['session_start', 'point']);
    clearSavedRecording(store);
    expect(items.has(STORAGE_KEY)).toBe(false);
  });
});

describe('replay', () => {
  const close = (a: number[], b: number[], tol: number) => a.every((x, k) => Math.abs(x - b[k]) <= tol);

  it('ends each edit on the recorded profile and reaches the same final state', async () => {
    const { rec, final } = await session();
    const events = parseJsonl(rec.toJsonl());
    let state = initialState(events[0] as EventOf<'session_start'>);
    for (const ev of events) {
      const before = state.sounding?.current;
      state = applyEvent(state, ev);
      if (ev.type !== 'edit') continue;
      expect(state.sounding!.current.t).toEqual(ev.after.t);
      // The path alone reproduces a drag: its last sample, applied to the profile before, gives `after`
      // (to the three decimals that are stored).
      if (ev.input === 'drag') {
        const redone = partialEdit(before!, ev, ev.path.at(-1)!.slice(1));
        for (const k of ['t', 'td', 'u', 'v'] as const) expect(close(redone[k], ev.after[k], 2e-3)).toBe(true);
      }
    }
    for (const k of ['t', 'td', 'u', 'v'] as const) expect(close(state.sounding!.current[k], final[k], 1e-3)).toBe(true);
    expect(state.time.mode).toBe('trend');
    expect(state.layers.showUncertainty).toBe(true);
    expect(state.editOption).toEqual({ editSigma: 1, lockRh: true });
    expect(state.mapView).toEqual({ lon: -94.2, lat: 39.1, zoom: 6.5 });
  });

  it('shows the in-between positions of a drag in time order', async () => {
    const { rec } = await session();
    const events = rec.sorted();
    const frames = buildFrames(events);
    expect(frames.filter((f) => f.final)).toHaveLength(events.length);
    for (let k = 1; k < frames.length; k++) expect(frames[k].event).toBeGreaterThanOrEqual(frames[k - 1].event);
    const firstEdit = events.findIndex((e) => e.type === 'edit');
    const drag = frames.filter((f) => f.event === firstEdit);
    expect(drag.length).toBeGreaterThan(2);
    // Temperature at the grabbed level rises steadily to its final value.
    const t6 = drag.map((f) => f.state.sounding!.current.t[6]);
    for (let k = 1; k < t6.length; k++) expect(t6[k]).toBeGreaterThan(t6[k - 1]);
    expect(drag.at(-1)!.ms).toBe(events[firstEdit].ms);
    expect(drag[0].ms).toBeGreaterThanOrEqual(events[firstEdit].ms - (events[firstEdit] as EventOf<'edit'>).duration_ms);
    // Reset puts the original back.
    const reset = frames.find((f) => f.final && events[f.event].type === 'reset')!;
    expect(reset.state.sounding!.current).toBe(reset.state.sounding!.original);
  });

  it('matches the fixture that the Python tools are tested with', async () => {
    const { rec } = await session();
    const jsonl = rec.toJsonl();
    if (process.env.WRITE_FIXTURE) writeFileSync(FIXTURE, jsonl);
    expect(existsSync(FIXTURE)).toBe(true);
    const fixture: RecEvent[] = parseJsonl(readFileSync(FIXTURE, 'utf8'));
    expect(fixture).toEqual(parseJsonl(jsonl));
  });
});
