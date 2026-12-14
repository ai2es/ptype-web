import aiLogo from '../assets/ai2es.png';
import ciraLogo from '../assets/CIRA.png';
import ncarLogo from '../assets/nsf-ncar.png';
import { useLayoutEffect, useRef, useState } from 'react';
import { RecordControls } from '../recording/RecordControls';
import { useApp } from '../state/store';

export const FULL_TITLE = 'Machine Learning Precipitation-Type Uncertainty Analysis';
export const SHORT_TITLE = 'ML P-Type Uncertainty';

/**
 * True when the full title fits on one line of the header. The full title is always present in a hidden,
 * unwrapped copy, and its width is compared with the room the heading has; a breakpoint would have to be
 * retuned whenever the title, the logos or the font changed.
 */
function useTitleFits() {
  const heading = useRef<HTMLHeadingElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const h = heading.current;
    const r = ruler.current;
    if (!h || !r) return;
    const check = () => setFits(r.offsetWidth <= h.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(h);
    // The ruler changes width when the web font arrives.
    observer.observe(r);
    return () => observer.disconnect();
  }, []);
  return { heading, ruler, fits };
}

export function Header() {
  const set = useApp((s) => s.set);
  const { heading, ruler, fits } = useTitleFits();
  const about = (
    <button type="button" className="about-button" onClick={() => set({ aboutOpen: true })} title="About the algorithm" aria-label="About the algorithm">
      ?
    </button>
  );
  return (
    <header className="header">
      <img className="logo logo-ncar" src={ncarLogo} alt="NSF NCAR, operated by UCAR" />
      <div className="title">
        <h1 ref={heading} title={fits ? undefined : FULL_TITLE}>
          {fits ? FULL_TITLE : SHORT_TITLE}
          {about}
          <span ref={ruler} className="title-ruler" aria-hidden="true">
            {FULL_TITLE}
            <span className="about-button" />
          </span>
        </h1>
      </div>
      <div className="header-right">
        <img className="logo" src={ciraLogo} alt="CIRA" />
        <img className="logo" src={aiLogo} alt="AI2ES" />
        <RecordControls />
        <button type="button" className="btn btn-ghost" onClick={() => set({ helpOpen: true })} title="Keyboard shortcuts (?)">
          Shortcuts
        </button>
      </div>
    </header>
  );
}
