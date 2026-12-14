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

/**
 * Recordings are kept in the browser's storage, one entry each under this prefix, so that a reload, a crash
 * or a download that did not arrive does not lose one. Nothing removes an entry except the person
 * (the Recordings list) or a newer recording needing the room.
 */
export const STORAGE_PREFIX = 'ptype-recording:';
/** How many recordings are kept; the oldest goes when another starts. */
export const KEEP_RECORDINGS = 4;
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export interface SavedRecording {
  filename: string;
  jsonl: string;
  /** False for a recording whose page went away before Stop was pressed. */
  complete: boolean;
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

  /** True when the last backup could not be written (storage full or switched off). */
  backupFailed = false;

  private events: RecEvent[] = [];
  private seq = 0;
  private t0 = 0;
  private dirty = false;

  constructor(private clock: Clock = systemClock) {}

  get count(): number {
    return this.events.length;
  }

  start(fields: StartFields, id: string = randomId()): void {
    const started = this.clock.wall();
    this.events = [];
    this.seq = 0;
    this.dirty = false;
    this.backupFailed = false;
    this.soundingId = 0;
    this.editId = 0;
    this.t0 = this.clock.now();
    this.sessionId = id;
    // 2026-01-31T12:34:56.789Z -> 20260131T123456Z
    this.filename = `ptype-rec_${started.toISOString().replace(/[-:]|\.\d+/g, '')}_${id}.jsonl`;
    this.active = true;
    this.log({ type: 'session_start', schema_version: SCHEMA_VERSION, session_id: id, ...fields });
  }

  /**
   * The place in the sequence for something happening now, for an event whose details arrive later.
   * `agoMs` puts the time back, for something that is only now known to have finished that long ago.
   */
  stamp(agoMs = 0): Stamp {
    return { seq: this.seq++, t: new Date(this.clock.wall().getTime() - agoMs).toISOString(), ms: Math.round(this.clock.now() - this.t0 - agoMs) };
  }

  /** Returns the event's place in the sequence, for `amend`. */
  log(body: EventBody, stamp?: Stamp): number {
    if (!this.active) return -1;
    const at = stamp ?? this.stamp();
    this.events.push({ ...at, ...body } as RecEvent);
    this.dirty = true;
    this.onChange?.();
    return at.seq;
  }

  /** Fill in fields of an event already written, when they were not known at the time. */
  amend(seq: number, fields: Partial<EventBody>): void {
    const k = this.events.findIndex((e) => e.seq === seq);
    if (!this.active || k < 0) return;
    this.events[k] = { ...this.events[k], ...fields } as RecEvent;
    this.dirty = true;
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

  /** This session as it is kept in the browser's storage. */
  file(): SavedRecording {
    return { filename: this.filename, jsonl: this.toJsonl(), complete: !this.active };
  }

  /**
   * Copy the session so far to `store` if it has changed since the last call. When the storage is full the
   * oldest other recordings are dropped to make room; if that is not enough, `backupFailed` is set so the
   * page can say so, and the recording in memory is unaffected.
   */
  persist(store: Store): void {
    if (!this.dirty || !this.filename) return;
    const key = STORAGE_PREFIX + this.filename;
    const value = JSON.stringify(this.file());
    const failedBefore = this.backupFailed;
    for (;;) {
      try {
        store.setItem(key, value);
        this.dirty = false;
        this.backupFailed = false;
        break;
      } catch (err) {
        const oldest = storedKeys(store).find((k) => k !== key);
        if (oldest === undefined) {
          this.backupFailed = true;
          if (!failedBefore) console.warn('Recording could not be backed up:', err);
          break;
        }
        removeSaved(store, oldest.slice(STORAGE_PREFIX.length));
      }
    }
    if (this.backupFailed !== failedBefore) this.onChange?.();
  }
}

/** Storage keys of the recordings kept, oldest first (the file name begins with the UTC start time). */
function storedKeys(store: Store): string[] {
  const keys: string[] = [];
  try {
    for (let k = 0; k < store.length; k++) {
      const key = store.key(k);
      if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
  } catch {
    // storage switched off
  }
  return keys.sort();
}

/** The recordings kept in the browser, newest first. */
export function savedRecordings(store: Store): SavedRecording[] {
  const out: SavedRecording[] = [];
  for (const key of storedKeys(store).reverse()) {
    try {
      const saved = JSON.parse(store.getItem(key) ?? 'null') as SavedRecording | null;
      if (saved && typeof saved.filename === 'string' && typeof saved.jsonl === 'string') out.push({ ...saved, complete: saved.complete === true });
    } catch {
      // not one of ours
    }
  }
  return out;
}

export function removeSaved(store: Store, filename: string): void {
  try {
    store.removeItem(STORAGE_PREFIX + filename);
  } catch {
    // nothing to remove
  }
}

/** Make room for a new recording: all but the newest `keep` go. */
export function pruneSaved(store: Store, keep: number = KEEP_RECORDINGS - 1): void {
  const keys = storedKeys(store);
  for (const key of keys.slice(0, Math.max(0, keys.length - keep))) removeSaved(store, key.slice(STORAGE_PREFIX.length));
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
