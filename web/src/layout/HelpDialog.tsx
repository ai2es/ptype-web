import { FRAME_SPEEDS, useApp } from '../state/store';
import { AVAILABILITY } from '../time/availability';
import { SHORTCUTS } from '../time/useKeyboardShortcuts';

export function HelpDialog() {
  const open = useApp((s) => s.helpOpen);
  const set = useApp((s) => s.set);
  if (!open) return null;
  return (
    <div className="dialog-backdrop" onClick={() => set({ helpOpen: false })}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        <table className="shortcut-table">
          <tbody>
            {SHORTCUTS.map((s) => (
              <tr key={s.keys}>
                <td><kbd>{s.keys}</kbd></td>
                <td>{s.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2>Using the map</h2>
        <p>
          Click anywhere in the forecast domain to open the sounding at that point. Drag the temperature, dewpoint
          or hodograph points to change the profile; the network re-runs in your browser and the probabilities update
          as you drag.
        </p>
        <p>
          <b>Copy link</b> in the header copies an address that reopens this view: the run and forecast hour, the
          layers and overlays shown, the map position and the sounding point. Edits to the sounding are not included.
        </p>
        <h2>The time bar</h2>
        <p>The dot after the valid time says what data the hour on screen has (hover over it for the same text):</p>
        <ul className="avail-key">
          {(['both', 'hrrr', 'none'] as const).map((k) => (
            <li key={k}>
              <span className={`avail avail-${AVAILABILITY[k].colour}`} aria-hidden="true" /> {AVAILABILITY[k].text}
            </li>
          ))}
        </ul>
        <p>
          It pulses while layers are loading. The speed button after the step buttons cycles the animation through
          1x, 2x, 4x and 8x, where 1x is {(1000 / FRAME_SPEEDS[0]).toFixed(1)} frames per second.
        </p>
        <h2>Model run and model trend</h2>
        <p>
          <b>Model run</b> steps through the forecast hours of one HRRR run. <b>Model trend</b> fixes the valid time
          and steps through every run that covers it, from the longest lead on the left to the analysis on the right,
          so you can see how the forecast for that moment changed from run to run. With a point selected, the panel
          also charts its probabilities from each run.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => set({ helpOpen: false })}>Close</button>
      </div>
    </div>
  );
}
