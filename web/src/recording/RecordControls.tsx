import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/store';
import { attachRecorder, startRecording, stopRecording } from './instrument';
import { pruneSaved, recorder, removeSaved, savedRecordings, type SavedRecording } from './recorder';
import { openReplay } from './replayControl';

/** How often an unfinished recording is copied to the browser's storage. */
const BACKUP_MS = 3000;

function download(file: SavedRecording): void {
  const url = URL.createObjectURL(new Blob([file.jsonl], { type: 'application/x-ndjson' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 2026-01-31 12:34:56 UTC, from ptype-rec_20260131T123456Z_abc123.jsonl. Seconds tell two short recordings apart. */
function startedLabel(filename: string): string {
  const m = /_(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(filename);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]} UTC` : filename;
}

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Record / Stop, the recordings kept in this browser, and Replay. Lives in the header. */
export function RecordControls() {
  const replaying = useApp((s) => !!s.replay);
  const [active, setActive] = useState(recorder.active);
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  /** The recording just stopped, kept in memory in case the browser's storage could not take it. */
  const [last, setLast] = useState<SavedRecording | null>(null);
  /** Recordings in the browser's storage, newest first. */
  const [kept, setKept] = useState<SavedRecording[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [backupFailed, setBackupFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  const refresh = () => setKept(savedRecordings(window.localStorage));

  useEffect(() => {
    attachRecorder();
    refresh();
  }, []);

  // While recording: tick the clock, back the session up, and back it up once more as the page goes away.
  useEffect(() => {
    if (!active) return;
    const backup = () => {
      recorder.persist(window.localStorage);
      setBackupFailed(recorder.backupFailed);
    };
    const tick = window.setInterval(() => setTick((n) => n + 1), 1000);
    const every = window.setInterval(backup, BACKUP_MS);
    window.addEventListener('pagehide', backup);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(every);
      window.removeEventListener('pagehide', backup);
    };
  }, [active]);

  // The list closes on a click anywhere else.
  useEffect(() => {
    if (!listOpen) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setListOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [listOpen]);

  const start = () => {
    setError(null);
    setLast(null);
    setListOpen(false);
    // Earlier recordings stay in the browser until they are deleted from the list; only the oldest make way.
    pruneSaved(window.localStorage);
    startRecording();
    recorder.persist(window.localStorage);
    setBackupFailed(recorder.backupFailed);
    setStartedAt(Date.now());
    setActive(true);
    refresh();
  };
  const stop = () => {
    stopRecording();
    // Kept in the browser as well as saved: a download can be blocked, or opened instead of saved (iPad).
    recorder.persist(window.localStorage);
    const file = recorder.file();
    download(file);
    setLast(file);
    setBackupFailed(false);
    setActive(false);
    refresh();
  };
  const remove = (file: SavedRecording) => {
    if (!window.confirm(`Delete ${file.filename} from this browser? Do this only once the file has been saved; it cannot be undone.`)) return;
    removeSaved(window.localStorage, file.filename);
    if (last?.filename === file.filename) setLast(null);
    refresh();
  };
  const open = (name: string, text: string) => {
    try {
      openReplay(name, text);
      setError(null);
      setListOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // The session being recorded is in storage too, as its backup; it is not offered until it is stopped.
  const stored = kept.filter((f) => !(active && f.filename === recorder.filename));
  // The recording just stopped is taken from memory: if the storage was full, its copy there is an older,
  // shorter one.
  const files = last && !active ? [last, ...stored.filter((f) => f.filename !== last.filename)] : stored;
  const unfinished = files.some((f) => !f.complete);

  return (
    <div className="record-controls" ref={box}>
      {active ? (
        <button type="button" className="btn btn-ghost is-recording keep-narrow" onClick={stop} title="Stop recording and save the file" aria-label="Stop recording">
          <i className="rec-dot" aria-hidden="true" />
          <span className="wide-label">Stop</span> {clock(Date.now() - startedAt)}
        </button>
      ) : (
        <button
          type="button" className="btn btn-ghost keep-narrow" onClick={start} disabled={replaying} aria-label="Record"
          title="Record what you do with the map and the sounding, to a file you can save. The file holds where you clicked, the soundings and your edits, and your browser's name; it stays in this browser until you save and send it."
        >
          <i className="rec-dot idle" aria-hidden="true" />
          <span className="wide-label">Record</span>
        </button>
      )}
      {files.length > 0 && (
        <button
          type="button" className="btn btn-ghost keep-narrow" onClick={() => setListOpen(!listOpen)} aria-expanded={listOpen}
          aria-label={unfinished ? 'Recover recording' : `Recordings kept in this browser (${files.length})`}
          title={unfinished ? 'A recording was not finished: it is kept in this browser and can be saved from here' : 'Recordings kept in this browser'}
        >
          <span className="wide-label">{unfinished ? 'Recover recording' : `Recordings (${files.length})`}</span>
          <span className="narrow-label">{unfinished ? 'Recover' : `↓ ${files.length}`}</span>
        </button>
      )}
      <button type="button" className="btn btn-ghost" onClick={() => picker.current?.click()} disabled={active} title="Play back a recording file">
        Replay
      </button>
      <input
        ref={picker}
        type="file"
        accept=".jsonl,.ndjson,application/x-ndjson,text/plain"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void file.text().then((text) => open(file.name, text));
          e.target.value = '';
        }}
      />
      {backupFailed && active && (
        <span className="record-error" role="alert">This browser's storage is full, so the recording is no longer backed up. Stop soon to save it.</span>
      )}
      {error && <span className="record-error" role="alert">{error}</span>}
      {listOpen && files.length > 0 && (
        <div className="recordings-list" role="dialog" aria-label="Recordings kept in this browser">
          <p>Kept in this browser until you delete them. Check that a file saved before deleting it here.</p>
          <ul>
            {files.map((f) => (
              <li key={f.filename}>
                <span className="recording-name" title={f.filename}>
                  {startedLabel(f.filename)}
                  {!f.complete && <em> · not finished</em>}
                </span>
                <button type="button" className="btn small" onClick={() => download(f)}>Save</button>
                <button type="button" className="btn small" onClick={() => open(f.filename, f.jsonl)} disabled={active}>Replay</button>
                <button type="button" className="btn small" onClick={() => remove(f)}>Delete</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
