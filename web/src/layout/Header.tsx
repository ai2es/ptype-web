import aiLogo from '../assets/ai2es.png';
import ciraLogo from '../assets/CIRA.png';
import ncarLogo from '../assets/nsf-ncar.png';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RecordControls } from '../recording/RecordControls';
import { syncUrl } from '../state/startup';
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

/**
 * Copies a link that reopens this exact setup (see state/permalink.ts). Where the browser will not let the
 * page write to the clipboard (an http address, or permission refused) the link is shown to copy by hand.
 */
function CopyLinkButton() {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [link, setLink] = useState('');
  const timer = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // The link box closes with Escape or a click anywhere else.
  useEffect(() => {
    if (status !== 'manual') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatus('idle');
    };
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setStatus('idle');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [status]);
  const copy = async () => {
    const href = syncUrl();
    setLink(href);
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(href);
      setStatus('copied');
      timer.current = window.setTimeout(() => setStatus('idle'), 2000);
    } catch {
      setStatus('manual');
    }
  };
  return (
    <div className="share" ref={box}>
      <button
        type="button" className="btn btn-ghost share-button" onClick={copy}
        title="Copy a link to this view: run, forecast hour, layers, map position and sounding point"
      >
        <span aria-live="polite">{status === 'copied' ? 'Link copied' : 'Copy link'}</span>
      </button>
      {status === 'manual' && (
        <div className="share-popover" role="dialog" aria-label="Link to this view">
          <input readOnly value={link} autoFocus onFocus={(e) => e.target.select()} aria-label="Link to this view" />
          <button type="button" className="btn small" onClick={() => setStatus('idle')}>Close</button>
        </div>
      )}
    </div>
  );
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
        <CopyLinkButton />
        <RecordControls />
        <button type="button" className="btn btn-ghost" onClick={() => set({ helpOpen: true })} title="Keyboard shortcuts (?)">
          Shortcuts
        </button>
      </div>
    </header>
  );
}
