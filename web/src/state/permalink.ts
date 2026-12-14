/**
 * The page setup as a query string. The address bar is kept in step with it while the page is used, and
 * the header's "Copy link" button copies it, so a link reopens the same run, hour, layers and map view.
 *
 * Parameters (all optional; a setting still at its first-load value is left out):
 *   init=2026-12-14T12:00Z  fh=6          model run and forecast hour (written once a run is chosen)
 *   mode=trend                            model trend mode
 *   basemap=terrain
 *   lat=39.740&lon=-104.990               sounding point
 *   fields=t2m,mslp                       HRRR fields drawn (always written; empty for none)
 *   map=6.20/39.7400/-104.9900            map zoom/latitude/longitude
 *   layers=states,roads,cities            boundary and road overlays switched on
 *   ptype=nn|bourgouin|off                most likely type from the network, from revised Bourgouin, or none
 *   unc=1   mask=0   op=0.60              uncertainty contours, reflectivity mask, p-type opacity
 *
 * Every value is checked on the way in; a malformed one is ignored and the setting keeps its default.
 */
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM } from '../map/style';
import { normalizeInit, type InitIso } from '../time/times';
import { DISPLAY_DEFAULTS, type AppState, type BoundaryId } from './store';

/** The part of the state a link carries. */
export type LinkedState = Pick<
  AppState,
  | 'init' | 'fhour' | 'mode' | 'basemap' | 'point' | 'activeFields' | 'mapView' | 'boundaries'
  | 'showPtype' | 'showBourgouin' | 'showUncertainty' | 'maskToPrecip' | 'ptypeOpacity'
>;

export interface UrlState {
  init: InitIso | null;
  fhour: number | null;
  patch: Partial<LinkedState>;
}

const BOUNDARY_IDS = Object.keys(DISPLAY_DEFAULTS.boundaries) as BoundaryId[];
const OPACITY_RANGE = [0.3, 1] as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Longitude in [-180, 180]: a point picked on another copy of the world is the same place. */
const wrapLon = (lon: number) => (lon >= -180 && lon <= 180 ? lon : ((((lon + 180) % 360) + 360) % 360) - 180);

function num(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
}

function flag(raw: string | null): boolean | null {
  return raw === '1' ? true : raw === '0' ? false : null;
}

/** Read a query string. `isField` says whether a field id is one the site knows. */
export function queryToState(q: URLSearchParams, isField: (id: string) => boolean): UrlState {
  const patch: Partial<LinkedState> = {};

  let init: InitIso | null = null;
  const rawInit = q.get('init');
  if (rawInit) {
    try {
      init = normalizeInit(rawInit);
    } catch {
      init = null;
    }
  }
  const fh = num(q.get('fh'));
  const fhour = fh !== null && Number.isInteger(fh) && fh >= 0 ? fh : null;

  const lat = num(q.get('lat'));
  const lon = num(q.get('lon'));
  if (lat !== null && lon !== null && Math.abs(lat) <= 90) patch.point = { lat, lon: wrapLon(lon) };

  if (q.has('fields')) patch.activeFields = [...new Set(q.get('fields')!.split(',').filter(isField))];
  if (q.get('mode') === 'trend') patch.mode = 'trend';
  if (q.get('basemap') === 'terrain') patch.basemap = 'terrain';

  const view = (q.get('map') ?? '').split('/').map((p) => num(p));
  if (view.length === 3 && view.every((v) => v !== null)) {
    const [zoom, vlat, vlon] = view as number[];
    patch.mapView = { zoom: clamp(zoom, MAP_MIN_ZOOM, MAP_MAX_ZOOM), lat: clamp(vlat, -85, 85), lon: wrapLon(vlon) };
  }

  if (q.has('layers')) {
    const on = new Set(q.get('layers')!.split(','));
    patch.boundaries = Object.fromEntries(BOUNDARY_IDS.map((id) => [id, on.has(id)])) as Record<BoundaryId, boolean>;
  }

  const ptype = q.get('ptype');
  if (ptype === 'nn') Object.assign(patch, { showPtype: true, showBourgouin: false });
  else if (ptype === 'bourgouin') Object.assign(patch, { showPtype: false, showBourgouin: true });
  else if (ptype === 'off') Object.assign(patch, { showPtype: false, showBourgouin: false });

  const unc = flag(q.get('unc'));
  if (unc !== null) patch.showUncertainty = unc;
  const mask = flag(q.get('mask'));
  if (mask !== null) patch.maskToPrecip = mask;
  const op = num(q.get('op'));
  if (op !== null) patch.ptypeOpacity = Math.round(clamp(op, ...OPACITY_RANGE) * 20) / 20;

  return { init, fhour, patch };
}

function ptypeChoice(s: Pick<LinkedState, 'showPtype' | 'showBourgouin'>): 'nn' | 'bourgouin' | 'off' {
  return s.showBourgouin ? 'bourgouin' : s.showPtype ? 'nn' : 'off';
}

/**
 * Write the state as a query string (no leading "?"). Commas, slashes and colons are left as they are,
 * which a query string allows, so the link stays readable.
 *
 * Until a run is chosen (the page is still loading), `pending` is the run and hour the page is about to
 * open, from its own address: written in their place, so a link copied then still names them. With
 * neither, the link has no run and opens the latest.
 */
export function stateToQuery(s: LinkedState, pending?: { init: InitIso | null; fhour: number | null }): string {
  const p: [string, string][] = [];
  const init = s.init ?? pending?.init ?? null;
  const fhour = s.init ? s.fhour : (pending?.fhour ?? null);
  if (init) p.push(['init', init]);
  if (init && fhour !== null) p.push(['fh', String(fhour)]);
  if (s.mode === 'trend') p.push(['mode', 'trend']);
  if (s.basemap === 'terrain') p.push(['basemap', 'terrain']);
  if (s.point) p.push(['lat', s.point.lat.toFixed(3)], ['lon', s.point.lon.toFixed(3)]);
  p.push(['fields', s.activeFields.join(',')]);
  if (s.mapView) p.push(['map', `${s.mapView.zoom.toFixed(2)}/${s.mapView.lat.toFixed(4)}/${s.mapView.lon.toFixed(4)}`]);
  if (BOUNDARY_IDS.some((id) => s.boundaries[id] !== DISPLAY_DEFAULTS.boundaries[id])) {
    p.push(['layers', BOUNDARY_IDS.filter((id) => s.boundaries[id]).join(',')]);
  }
  const ptype = ptypeChoice(s);
  if (ptype !== ptypeChoice(DISPLAY_DEFAULTS)) p.push(['ptype', ptype]);
  if (s.showUncertainty !== DISPLAY_DEFAULTS.showUncertainty) p.push(['unc', s.showUncertainty ? '1' : '0']);
  if (s.maskToPrecip !== DISPLAY_DEFAULTS.maskToPrecip) p.push(['mask', s.maskToPrecip ? '1' : '0']);
  if (Math.abs(s.ptypeOpacity - DISPLAY_DEFAULTS.ptypeOpacity) > 1e-6) p.push(['op', s.ptypeOpacity.toFixed(2)]);
  const enc = (v: string) => encodeURIComponent(v).replace(/%2C/g, ',').replace(/%2F/g, '/').replace(/%3A/g, ':');
  return p.map(([k, v]) => `${k}=${enc(v)}`).join('&');
}
