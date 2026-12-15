import { useEffect, useRef } from 'react';
import { useApp } from '../state/store';
import { formatUtc, validDate } from '../time/times';
import { applyEdit, beginEdit, endEdit, resetSounding } from './controller';
import { Hodograph } from './Hodograph';
import { ProbabilityBars } from './ProbabilityBars';
import { profilesEqual } from './profile';
import { SkewT } from './SkewT';
import { PointSeries } from './PointSeries';

/** Matches the narrow-screen rule in theme.css, where the panel sits below the map. */
const NARROW = '(max-width: 900px)';

export function SoundingPanel() {
  const sounding = useApp((s) => s.sounding);
  const init = useApp((s) => s.init);
  const fhour = useApp((s) => s.fhour);
  const editSigma = useApp((s) => s.editSigma);
  const lockRh = useApp((s) => s.lockRh);
  const showWetBulb = useApp((s) => s.showWetBulb);
  const set = useApp((s) => s.set);
  const setPoint = useApp((s) => s.setPoint);
  const point = useApp((s) => s.point);
  // A recording being played back: the panel shows it and cannot be changed.
  const replaying = useApp((s) => !!s.replay);
  const panel = useRef<HTMLElement>(null);
  const lastPoint = useRef(point);

  // On a phone the panel is below the map and mostly off the screen, so a tap on the map would seem to do
  // nothing. Bring the panel into view whenever a point is chosen, including one that came with the address.
  useEffect(() => {
    const changed = point !== lastPoint.current;
    lastPoint.current = point;
    const scroller = panel.current?.parentElement;
    // Only the area under the time bar scrolls; scrollIntoView would also nudge the whole page. The jump is
    // immediate: an animated scroll was dropped when the sounding arrived and changed the panel's height.
    if (changed && point && panel.current && scroller && window.matchMedia(NARROW).matches) {
      scroller.scrollTo({ top: panel.current.offsetTop - scroller.offsetTop });
    }
  }, [point]);
  const backToMap = () => panel.current?.parentElement?.scrollTo({ top: 0 });

  const { current, original } = sounding;
  const modified = !!current && !!original && !profilesEqual(current, original);
  const edit = { sigma: editSigma, lockRh };

  return (
    <aside ref={panel} className="sounding-panel" aria-label="Sounding at the selected point">
      <div className="panel-head">
        <div>
          <h2>Sounding</h2>
          {sounding.cell && init && (
            <p className="sub">
              {sounding.cell.lat.toFixed(2)}°N, {Math.abs(sounding.cell.lon).toFixed(2)}°{sounding.cell.lon < 0 ? 'W' : 'E'} ·{' '}
              {formatUtc(validDate(init, fhour))}
            </p>
          )}
        </div>
        {sounding.status !== 'idle' && (
          <div className="panel-actions">
            <button type="button" className="btn btn-ghost small only-narrow" onClick={backToMap}>Back to map</button>
            <button type="button" className="btn btn-ghost small" disabled={replaying} onClick={() => setPoint(null)}>Close</button>
          </div>
        )}
      </div>

      {sounding.status === 'idle' && (
        <p className="empty">Click a point on the map to see its forecast sounding and precipitation-type probabilities.</p>
      )}
      {(sounding.status === 'unavailable' || sounding.status === 'error') && <p className="empty">{sounding.message}</p>}
      {sounding.status === 'loading' && !current && <p className="empty">Loading sounding…</p>}

      {current && original && (
        <>
          <div className={`edit-bar${modified ? ' is-modified' : ''}`} inert={replaying}>
            <span className="edit-state">{modified ? 'Modified' : 'Forecast'}</span>
            <label className="drag-width" title="How many neighbouring levels move with the point you drag">
              Drag
              <select value={editSigma} onChange={(e) => set({ editSigma: Number(e.target.value) })}>
                <option value={0}>one level</option>
                <option value={1}>a thin layer</option>
                <option value={2}>a layer</option>
                <option value={4}>a deep layer</option>
              </select>
            </label>
            <label title="Dewpoint follows temperature so relative humidity stays the same">
              <input type="checkbox" checked={lockRh} onChange={() => set({ lockRh: !lockRh })} />
              Keep RH
            </label>
            <label title="Draw the wet-bulb temperature, and mark the highest level where it is 0 °C">
              <input type="checkbox" checked={showWetBulb} onChange={() => set({ showWetBulb: !showWetBulb })} />
              Wet-bulb
            </label>
            <button type="button" className="btn small" disabled={!modified} onClick={resetSounding}>Reset</button>
          </div>

          <SkewT profile={current} original={original} modified={modified} edit={edit} showWetBulb={showWetBulb} onEdit={applyEdit} onEditStart={beginEdit} onEditEnd={endEdit} />

          <div className="panel-row">
            <section>
              <h3>Hodograph</h3>
              <Hodograph profile={current} original={original} modified={modified} edit={edit} onEdit={applyEdit} onEditStart={beginEdit} onEditEnd={endEdit} />
            </section>
            <section className="prob-col">
              <h3>Precipitation type probability</h3>
              {sounding.modelError ? (
                <p className="empty">{sounding.modelError}</p>
              ) : (
                <ProbabilityBars prediction={sounding.prediction} original={sounding.originalPrediction} modified={modified} />
              )}
            </section>
          </div>
        </>
      )}
      {/* Outside the block above: the frame on screen may have no sounding while other frames of the loop do. */}
      <PointSeries />
    </aside>
  );
}
