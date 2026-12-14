import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/store';
import { attachRecorder, startRecording, stopRecording } from './instrument';
import { clearSavedRecording, recorder, savedRecording, type SavedRecording } from './recorder';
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

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Record / Stop, the file of the last recording, and Replay. Lives in the header. */
export function RecordControls() {
  const replaying = useApp((s) => !!s.replay);
  const [active, setActive] = useState(recorder.active);
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  const [last, setLast] = useState<SavedRecording | null>(null);
  /** A recording that an earlier visit to the page did not finish. */
  const [left, setLeft] = useState<SavedRecording | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    attachRecorder();
    setLeft(savedRecording(window.localStorage));
  }, []);

  // While recording: tick the clock, back the session up, and back it up once more as the page goes away.
  useEffect(() => {
    if (!active) return;
    const tick = window.setInterval(() => setTick((n) => n + 1), 1000);
    const backup = window.setInterval(() => recorder.persist(window.localStorage), BACKUP_MS);
    const leaving = () => recorder.persist(window.localStorage);
    window.addEventListener('pagehide', leaving);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(backup);
      window.removeEventListener('pagehide', leaving);
    };
  }, [active]);

  const recover = () => {
    if (!left) return;
    download(left);
    clearSavedRecording(window.localStorage);
    setLeft(null);
  };
  const start = () => {
    setError(null);
    setLast(null);
    // The backup has room for one recording, so an unsaved earlier one is saved before it is replaced.
    recover();
    startRecording();
    setStartedAt(Date.now());
    setActive(true);
  };
  const stop = () => {
    stopRecording();
    const file = { filename: recorder.filename, jsonl: recorder.toJsonl() };
    download(file);
    clearSavedRecording(window.localStorage);
    setLast(file);
    setActive(false);
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      openReplay(file.name, await file.text());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="record-controls">
      {active ? (
        <button type="button" className="btn btn-ghost is-recording" onClick={stop} title="Stop recording and save the file">
          <i className="rec-dot" aria-hidden="true" />
          Stop {clock(Date.now() - startedAt)}
        </button>
      ) : (
        <button type="button" className="btn btn-ghost" onClick={start} disabled={replaying} title="Record what you do with the map and the sounding, to a file you can save">
          <i className="rec-dot idle" aria-hidden="true" />
          Record
        </button>
      )}
      {!active && last && (
        <button type="button" className="btn btn-ghost" onClick={() => download(last)} title={last.filename}>
          Save again
        </button>
      )}
      {!active && left && (
        <button type="button" className="btn btn-ghost" onClick={recover} title={`An earlier recording was not saved: ${left.filename}`}>
          Recover recording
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
          void open(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {error && <span className="record-error" role="alert">{error}</span>}
    </div>
  );
}
