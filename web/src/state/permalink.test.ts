import { describe, expect, it } from 'vitest';
import { queryToState, stateToQuery, type LinkedState } from './permalink';
import { DISPLAY_DEFAULTS } from './store';

const FIELDS = new Set(['t2m', 'mslp', 'refc']);
const isField = (id: string) => FIELDS.has(id);
const read = (query: string) => queryToState(new URLSearchParams(query), isField);

const base: LinkedState = {
  init: '2026-12-14T12:00Z',
  fhour: 6,
  mode: 'run',
  basemap: 'plain',
  point: null,
  activeFields: ['t2m'],
  mapView: null,
  ...DISPLAY_DEFAULTS,
  boundaries: { ...DISPLAY_DEFAULTS.boundaries },
};

describe('stateToQuery', () => {
  it('writes only the run, hour and fields when everything else is at its default', () => {
    expect(stateToQuery(base)).toBe('init=2026-12-14T12:00Z&fh=6&fields=t2m');
  });

  it('leaves the run out before one is chosen, or keeps the one the page is opening', () => {
    expect(stateToQuery({ ...base, init: null })).toBe('fields=t2m');
    expect(stateToQuery({ ...base, init: null, showUncertainty: true }, { init: '2026-12-14T06:00Z', fhour: 3 })).toBe(
      'init=2026-12-14T06:00Z&fh=3&fields=t2m&unc=1',
    );
    expect(stateToQuery({ ...base, init: null }, { init: '2026-12-14T06:00Z', fhour: null })).toBe('init=2026-12-14T06:00Z&fields=t2m');
    // Once a run is chosen it wins over the pending one.
    expect(stateToQuery(base, { init: '2026-12-14T06:00Z', fhour: 3 })).toBe('init=2026-12-14T12:00Z&fh=6&fields=t2m');
  });

  it('writes every changed setting, readably', () => {
    const q = stateToQuery({
      ...base,
      mode: 'trend',
      basemap: 'terrain',
      point: { lat: 39.74, lon: -104.99 },
      activeFields: ['t2m', 'mslp'],
      mapView: { zoom: 6.2, lat: 39.74, lon: -104.99 },
      boundaries: { states: true, counties: true, cwas: false, roads: false, cities: true },
      showPtype: false,
      showBourgouin: true,
      showUncertainty: true,
      maskToPrecip: false,
      ptypeOpacity: 0.6,
    });
    expect(q).toBe(
      'init=2026-12-14T12:00Z&fh=6&mode=trend&basemap=terrain&lat=39.740&lon=-104.990&fields=t2m,mslp' +
        '&map=6.20/39.7400/-104.9900&layers=states,counties,cities&ptype=bourgouin&unc=1&mask=0&op=0.60',
    );
  });

  it('writes an empty layers list when every overlay is off', () => {
    const off = { states: false, counties: false, cwas: false, roads: false, cities: false };
    expect(stateToQuery({ ...base, boundaries: off })).toContain('&layers=');
    expect(read(stateToQuery({ ...base, boundaries: off })).patch.boundaries).toEqual(off);
  });
});

describe('queryToState', () => {
  it('round-trips a full setup', () => {
    const state: LinkedState = {
      ...base,
      mode: 'trend',
      basemap: 'terrain',
      point: { lat: 39.74, lon: -104.99 },
      activeFields: ['mslp', 'refc'],
      mapView: { zoom: 8.5, lat: 40.0153, lon: -105.2705 },
      boundaries: { states: false, counties: true, cwas: true, roads: true, cities: false },
      showPtype: false,
      showBourgouin: false,
      showUncertainty: true,
      maskToPrecip: false,
      ptypeOpacity: 0.45,
    };
    const { init, fhour, patch } = read(stateToQuery(state));
    expect(init).toBe(state.init);
    expect(fhour).toBe(state.fhour);
    expect({ ...base, ...patch }).toEqual(state);
  });

  it('leaves a short link at the defaults', () => {
    expect(read('init=2026-12-14T12:00Z&fh=6&fields=t2m')).toEqual({
      init: '2026-12-14T12:00Z',
      fhour: 6,
      patch: { activeFields: ['t2m'] },
    });
  });

  it('reads the ptype choices', () => {
    expect(read('ptype=nn').patch).toMatchObject({ showPtype: true, showBourgouin: false });
    expect(read('ptype=bourgouin').patch).toMatchObject({ showPtype: false, showBourgouin: true });
    expect(read('ptype=off').patch).toMatchObject({ showPtype: false, showBourgouin: false });
  });

  it('still reads links with encoded commas, slashes and colons', () => {
    const { init, patch } = read('init=2026-12-14T12%3A00Z&fields=t2m%2Cmslp&map=5%2F40%2F-100');
    expect(init).toBe('2026-12-14T12:00Z');
    expect(patch.activeFields).toEqual(['t2m', 'mslp']);
    expect(patch.mapView).toEqual({ zoom: 5, lat: 40, lon: -100 });
  });

  it('clamps values outside their range and wraps longitudes', () => {
    const { patch } = read('map=20/89/-200&op=5');
    expect(patch.mapView).toEqual({ zoom: 13, lat: 85, lon: 160 });
    expect(patch.ptypeOpacity).toBe(1);
    expect(read('map=1/0/0&op=0').patch).toMatchObject({ mapView: { zoom: 3 }, ptypeOpacity: 0.3 });
  });

  it('ignores malformed values and unknown ids', () => {
    const { init, fhour, patch } = read(
      'init=yesterday&fh=-1&lat=abc&lon=10&fields=t2m,bogus,t2m&map=6/40&layers=roads,schools&ptype=maybe&unc=yes&mask=&op=x&places=districts',
    );
    expect(init).toBeNull();
    expect(fhour).toBeNull();
    expect(patch).toEqual({
      activeFields: ['t2m'],
      boundaries: { states: false, counties: false, cwas: false, roads: true, cities: false },
    });
    expect(read('fh=2.5&lat=95&lon=0').fhour).toBeNull();
    expect(read('lat=95&lon=0').patch.point).toBeUndefined();
  });

  it('keeps a sounding point picked on another copy of the world', () => {
    expect(read('lat=39.740&lon=255.010').patch.point).toEqual({ lat: 39.74, lon: expect.closeTo(-104.99, 6) });
    expect(read('lat=39.740&lon=-464.990').patch.point).toEqual({ lat: 39.74, lon: expect.closeTo(-104.99, 6) });
  });
});
