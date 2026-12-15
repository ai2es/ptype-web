import { useEffect } from 'react';
import { showFrame, stepEvent } from '../recording/replayControl';
import { FRAME_SPEEDS, loopFrames, useApp } from '../state/store';

export const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: '← / →  or  , / .', action: 'Previous / next forecast hour (model trend: older / newer run)' },
  { keys: 'Space', action: 'Play or pause the animation' },
  { keys: 'Home / End', action: 'First / last forecast hour (model trend: longest lead / analysis)' },
  { keys: 'Shift + ← / →', action: 'Previous / next model run (model trend: valid time one hour earlier / later)' },
  { keys: '[ / ]', action: 'Slower / faster animation' },
  { keys: 'Esc', action: 'Stop animation, close dialogs' },
  { keys: '?', action: 'Show this help' },
];

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button'].includes(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const s = useApp.getState();
      if (s.replay) {
        // The same keys move through the recording; the page's own time controls are off meanwhile.
        const r = s.replay;
        const atEnd = r.index >= r.frames.length - 1;
        switch (e.key) {
          case 'ArrowLeft': case ',': case '<': stepEvent(-1); break;
          case 'ArrowRight': case '.': case '>': stepEvent(1); break;
          case ' ': showFrame(atEnd && !r.playing ? 0 : r.index, { playing: !r.playing }); break;
          case 'Home': showFrame(0, { playing: false }); break;
          case 'End': showFrame(r.frames.length - 1, { playing: false }); break;
          case 'Escape': showFrame(r.index, { playing: false }); s.set({ helpOpen: false, aboutOpen: false }); break;
          case '?': s.set({ helpOpen: !s.helpOpen }); break;
          default: return;
        }
        e.preventDefault();
        return;
      }
      const speed = (delta: number) => {
        const k = FRAME_SPEEDS.indexOf(s.frameMs);
        const next = Math.max(0, Math.min(FRAME_SPEEDS.length - 1, (k < 0 ? 0 : k) + delta));
        s.setFrameMs(FRAME_SPEEDS[next]);
      };
      const step = (delta: number) => {
        s.setPlaying(false);
        if (e.shiftKey) s.stepInit(delta);
        else s.stepFhour(delta);
      };
      switch (e.key) {
        case 'ArrowLeft': step(-1); break;
        case 'ArrowRight': step(1); break;
        case ',': case '<': s.setPlaying(false); s.stepFhour(-1); break;
        case '.': case '>': s.setPlaying(false); s.stepFhour(1); break;
        case ' ': s.setPlaying(!s.playing); break;
        case 'Home': s.setPlaying(false); s.setFrame(0); break;
        case 'End': s.setPlaying(false); s.setFrame(loopFrames(s).length - 1); break;
        case '[': speed(-1); break;
        case ']': speed(1); break;
        case '?': s.set({ helpOpen: !s.helpOpen }); break;
        case 'Escape': s.setPlaying(false); s.set({ helpOpen: false, aboutOpen: false }); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
