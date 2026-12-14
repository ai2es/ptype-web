/**
 * Turns the stream of small changes a drag (or a run of arrow-key presses) makes into one `edit` event.
 * The sounding controller reports begin, move and end; the event is written once the network has
 * answered for the final profile.
 */
import type { Prediction } from '../model/evidential';
import type { Profile } from '../sounding/profile';
import { soundingStats, type SoundingStats } from '../sounding/stats';
import { CLASSES, type EditSource, type EditVar, type PredictionFields, type Probs, type ProfileVars, type Stamp } from './events';
import type { Clock, Recorder } from './recorder';

export interface EditMeta {
  source: EditSource;
  var: EditVar;
  input: 'drag' | 'key';
  level: number;
}

export interface EditSettings {
  sigma: number;
  lockRh: boolean;
}

/** Path samples are kept at most this often (20 Hz); the last position is always kept. */
const SAMPLE_MS = 50;
/** Arrow-key presses on one handle closer together than this are one edit. */
export const KEY_IDLE_MS = 1000;

const round = (x: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};
const round3 = (values: number[]) => values.map((x) => round(x, 3));

export function profileVars(p: Profile): ProfileVars {
  return { t: round3(p.t), td: round3(p.td), u: round3(p.u), v: round3(p.v) };
}

/** Layer statistics to three decimals (NaN, where there is no such layer, is written as null). */
export function statsFields(t: number[], heights: number[]): SoundingStats {
  const s = soundingStats(t, heights);
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round(v, 3)])) as unknown as SoundingStats;
}

export function predictionFields(p: Prediction | null | undefined): PredictionFields {
  if (!p) return { probs: null, uncertainty: null };
  const probs = Object.fromEntries(CLASSES.map((c, k) => [c, round(p.probs[k], 4)])) as Probs;
  return { probs, uncertainty: round(p.u, 4) };
}

interface Open {
  meta: EditMeta;
  settings: EditSettings;
  soundingId: number;
  began: number;
  height: number;
  pressure: number;
  /** Change at the grabbed level since the gesture began. */
  delta: number[];
  path: number[][];
  lastSample: number;
  profile: Profile | null;
  prediction: Promise<Prediction | null> | null;
}

export class GestureLog {
  private open: Open | null = null;
  private pending = new Set<() => void>();
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private rec: Recorder,
    private clock: Clock = { now: () => performance.now(), wall: () => new Date() },
  ) {
    rec.beforeStop = () => this.flush();
  }

  /** A handle was grabbed (or nudged with a key). `start` is the profile before the change. */
  begin(meta: EditMeta, start: Profile, settings: EditSettings): void {
    if (!this.rec.active) return;
    const o = this.open;
    // More key presses on the same handle carry on the edit already open.
    if (o && meta.input === 'key' && o.meta.input === 'key' && o.meta.source === meta.source && o.meta.var === meta.var && o.meta.level === meta.level) return;
    this.end();
    this.open = {
      meta,
      settings,
      soundingId: this.rec.soundingId,
      began: this.clock.now(),
      height: start.heights[meta.level],
      pressure: start.p[meta.level],
      delta: meta.var === 'wind' ? [0, 0] : [0],
      path: [],
      lastSample: -Infinity,
      profile: null,
      prediction: null,
    };
  }

  /**
   * The profile changed. For a drag, `delta` is the change since the drag began; for a key press, the size
   * of that one step.
   */
  move(profile: Profile, delta: number[], prediction: Promise<Prediction | null>): void {
    const o = this.open;
    if (!o) return;
    o.delta = o.meta.input === 'key' ? o.delta.map((d, k) => d + (delta[k] ?? 0)) : delta;
    o.profile = profile;
    o.prediction = prediction;
    const now = this.clock.now();
    if (o.meta.input === 'key' || now - o.lastSample >= SAMPLE_MS) {
      o.path.push(this.sample(o, now));
      o.lastSample = now;
    }
    if (o.meta.input === 'key') {
      if (this.idle) clearTimeout(this.idle);
      this.idle = setTimeout(() => this.end(), KEY_IDLE_MS);
    }
  }

  private sample(o: Open, now: number): number[] {
    return [Math.round(now - o.began), ...o.delta.map((d) => round(d, 3))];
  }

  /**
   * Something else is about to be written. A run of key presses that is still waiting for another press
   * ends here, so that it comes before that event in the file, as it did on screen. A drag carries on.
   */
  settle(): void {
    if (this.open?.meta.input === 'key') this.end();
  }

  /** The handle was let go. Does nothing if no edit is open, so it is safe to call at any time. */
  end(): void {
    const o = this.open;
    this.open = null;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    // A handle that was pressed and released without moving is not an edit.
    if (!o || !o.profile || !this.rec.active) return;

    // A run of key presses ended at its last press, not when the wait for another one ran out.
    const ended = this.clock.now();
    const now = o.meta.input === 'key' ? o.lastSample : ended;
    const last = this.sample(o, now);
    const prev = o.path[o.path.length - 1];
    if (!prev || prev.slice(1).some((d, k) => d !== last[k + 1])) o.path.push(last);

    const stamp: Stamp = this.rec.stamp(ended - now);
    const editId = ++this.rec.editId;
    const profile = o.profile;
    const names = o.meta.var === 'wind' ? (['u', 'v'] as const) : ([o.meta.var] as const);
    let done = false;
    const write = (prediction: Prediction | null) => {
      if (done) return;
      done = true;
      this.pending.delete(giveUp);
      this.rec.log(
        {
          type: 'edit',
          edit_id: editId,
          sounding_id: o.soundingId,
          source: o.meta.source,
          var: o.meta.var,
          input: o.meta.input,
          level: o.meta.level,
          height_m: o.height,
          p_hPa: round(o.pressure, 1),
          sigma: o.settings.sigma,
          lock_rh: o.settings.lockRh,
          delta: Object.fromEntries(names.map((n, k) => [n, round(o.delta[k], 3)])),
          duration_ms: Math.round(now - o.began),
          path: o.path,
          after: profileVars(profile),
          ...predictionFields(prediction),
          stats: statsFields(profile.t, profile.heights),
        },
        stamp,
      );
    };
    const giveUp = () => write(null);
    this.pending.add(giveUp);
    (o.prediction ?? Promise.resolve(null)).then(write, giveUp);
  }

  /** Close the open edit and write every edit still waiting for its prediction, without one. */
  flush(): void {
    this.end();
    for (const giveUp of [...this.pending]) giveUp();
  }
}
