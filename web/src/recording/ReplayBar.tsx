import { useEffect } from 'react';
import { useApp } from '../state/store';
import { closeReplay, holdMs, showFrame, stepEvent } from './replayControl';

const SPEEDS = [0.5, 1, 2, 4, 8];
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** Transport controls for a recording being played back. Shown under the time bar while one is open. */
export function ReplayBar() {
  const replay = useApp((s) => s.replay);
  const playing = replay?.playing ?? false;
  const index = replay?.index ?? 0;
  const speed = replay?.speed ?? 1;

  useEffect(() => {
    const r = useApp.getState().replay;
    if (!r || !playing) return;
    if (index >= r.frames.length - 1) {
      showFrame(index, { playing: false });
      return;
    }
    const timer = window.setTimeout(() => showFrame(index + 1), holdMs(r.frames, index, speed));
    return () => window.clearTimeout(timer);
  }, [playing, index, speed]);

  if (!replay) return null;
  const { frames, name } = replay;
  const frame = frames[index];
  const atEnd = index >= frames.length - 1;
  const events = frames[frames.length - 1].event + 1;

  return (
    <div className="replay-bar" role="region" aria-label="Recording playback">
      <span className="replay-name" title={name}>Replaying {name}</span>
      <div className="transport">
        <button type="button" className="btn icon" onClick={() => stepEvent(-1)} disabled={index === 0} title="Previous event" aria-label="Previous event">⏮</button>
        <button
          type="button"
          className="btn icon btn-primary"
          onClick={() => showFrame(atEnd ? 0 : index, { playing: !playing })}
          title={playing ? 'Pause' : 'Play'}
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button type="button" className="btn icon" onClick={() => stepEvent(1)} disabled={atEnd} title="Next event" aria-label="Next event">⏭</button>
      </div>
      <input
        className="replay-slider"
        type="range"
        min={0}
        max={frames.length - 1}
        value={index}
        onChange={(e) => showFrame(Number(e.target.value), { playing: false })}
        aria-label="Position in the recording"
      />
      <span className="replay-what">
        <b>{clock(frame.ms)}</b> · event {frame.event + 1} of {events} · {frame.label}
      </span>
      <label>
        Speed
        <select value={speed} onChange={(e) => showFrame(index, { speed: Number(e.target.value) })}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>{s}×</option>
          ))}
        </select>
      </label>
      <button type="button" className="btn small" onClick={closeReplay}>Exit replay</button>
    </div>
  );
}
