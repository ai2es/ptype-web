/**
 * Collects the events of one recording session in memory and turns them into a JSON Lines file.
 * Nothing here touches the page or the app state, so it runs in tests as it does in the browser.
 */
import { SCHEMA_VERSION, type EventBody, type RecEvent, type Stamp } from './events';

export interface Clock {
  /** Monotonic milliseconds. */
  now(): number;
  wall(): Date;
}

const systemClock: Clock = { now: () => performance.now(), wall: () => new Date() };

/** Where an unfinished recording is kept so that a reload or a crash does not lose it. */
export const STORAGE_KEY = 'ptype-recording';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SavedRecording {
  filename: string;
  jsonl: string;
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 8).padEnd(6, '0');
}

type StartFields = Omit<Extract<EventBody, { type: 'session_start' }>, 'type' | 'schema_version' | 'session_id'>;

export class Recorder {
  active = false;
  sessionId = '';
  filename = '';
  /** Counters for the ids that tie edits to the sounding they were made on. */
  soundingId = 0;
  editId = 0;
  /** Called first thing in stop(), for whoever still holds an unfinished event. */
  beforeStop: (() => void) | null = null;
  /** Called after every change, for the user interface. */
  onChange: (() => void) | null = null;

  private events: RecEvent[] = [];
  private seq = 0;
  private t0 = 0;
  private saved = 0;

  constructor(private clock: Clock = systemClock) {}

  get count(): number {
    return this.events.length;
  }

  start(fields: StartFields, id: string = randomId()): void {
    const started = this.clock.wall();
    this.events = [];
    this.seq = 0;
    this.saved = 0;
    this.soundingId = 0;
    this.editId = 0;
    this.t0 = this.clock.now();
    this.sessionId = id;
    // 2026-01-31T12:34:56.789Z -> 20260131T123456Z
    this.filename = `ptype-rec_${started.toISOString().replace(/[-:]|\.\d+/g, '')}_${id}.jsonl`;
    this.active = true;
    this.log({ type: 'session_start', schema_version: SCHEMA_VERSION, session_id: id, ...fields });
  }

  /** The place in the sequence for something happening now, for an event whose details arrive later. */
  stamp(): Stamp {
    return { seq: this.seq++, t: this.clock.wall().toISOString(), ms: Math.round(this.clock.now() - this.t0) };
  }

  log(body: EventBody, stamp?: Stamp): void {
    if (!this.active) return;
    this.events.push({ ...(stamp ?? this.stamp()), ...body } as RecEvent);
    this.onChange?.();
  }

  stop(): void {
    if (!this.active) return;
    this.beforeStop?.();
    const stamp = this.stamp();
    this.log({ type: 'session_stop', n_events: this.events.length + 1, duration_ms: stamp.ms }, stamp);
    this.active = false;
    this.onChange?.();
  }

  /** Events in the order they happened (an edit is written when its prediction arrives, so it can be late). */
  sorted(): RecEvent[] {
    return [...this.events].sort((a, b) => a.seq - b.seq);
  }

  toJsonl(): string {
    return this.sorted().map((e) => JSON.stringify(e)).join('\n') + '\n';
  }

  /** Copy the session so far to `store` if it has grown since the last call. */
  persist(store: Store): void {
    if (this.events.length === this.saved) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify({ filename: this.filename, jsonl: this.toJsonl() } satisfies SavedRecording));
      this.saved = this.events.length;
    } catch (err) {
      // Storage full or switched off: the recording in memory is unaffected.
      console.warn('Recording could not be backed up:', err);
    }
  }
}

/** A recording left behind by a page that closed before it was saved. */
export function savedRecording(store: Store): SavedRecording | null {
  try {
    const raw = store.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as SavedRecording) : null;
    return saved && typeof saved.filename === 'string' && typeof saved.jsonl === 'string' ? saved : null;
  } catch {
    return null;
  }
}

export function clearSavedRecording(store: Store): void {
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    // nothing to clear
  }
}

/** Read a recording file. Throws if it is not one, or is from a newer version of the format. */
export function parseJsonl(text: string): RecEvent[] {
  const events = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, k) => {
      try {
        return JSON.parse(line) as RecEvent;
      } catch {
        throw new Error(`Line ${k + 1} is not valid JSON.`);
      }
    })
    .sort((a, b) => a.seq - b.seq);
  const first = events[0];
  if (!first || first.type !== 'session_start') throw new Error('This is not a recording file: it does not begin with session_start.');
  if (first.schema_version > SCHEMA_VERSION) throw new Error(`This recording uses format version ${first.schema_version}; this page reads up to ${SCHEMA_VERSION}.`);
  return events;
}

/** The recorder the app uses. */
export const recorder = new Recorder();
