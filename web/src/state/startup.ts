/** Chooses the run shown on first load and keeps the URL in step with the state. */
import { hrrrAvailable } from '../data/hrrr';
import { fetchManifest } from '../data/manifest';
import { FIELD_BY_ID } from '../fields/registry';
import { shiftInit, toInitIso, type InitIso } from '../time/times';
import { queryToState, stateToQuery } from './permalink';
import { watchManifest } from './refresh';
import { maxFhour, useApp, type AppState } from './store';

/** Most recent HRRR run whose first forecast hour is on the NOAA bucket. */
export async function latestHrrrInit(): Promise<InitIso> {
  let init = toInitIso(new Date());
  for (let k = 0; k < 8; k++) {
    if (await hrrrAvailable(init, 1)) return init;
    init = shiftInit(init, -1);
  }
  return init;
}

function readUrl() {
  return queryToState(new URLSearchParams(window.location.search), (id) => FIELD_BY_ID.has(id));
}

/**
 * Put the settings in the address into the state. Called before the first render, so the map is created
 * at a linked view and the linked layers are on from the start.
 */
export function applyUrlState(): void {
  useApp.getState().set(readUrl().patch);
}

/**
 * Write the state into the address now and return the full link (the "Copy link" button). While the page
 * is still choosing a run, the run and hour already in the address are kept.
 */
export function syncUrl(s: AppState = useApp.getState()): string {
  // A recording being played back is not the person's own view: the address keeps the view from before it,
  // so a reload or a copied link goes back there.
  if (s.replay) return window.location.href;
  const query = stateToQuery(s, s.init ? undefined : readUrl());
  window.history.replaceState(null, '', `${window.location.pathname}?${query}`);
  return window.location.href;
}

export async function startApp(): Promise<void> {
  const app = useApp.getState();
  // The settings in the address were applied by applyUrlState before the first render.
  const url = readUrl();

  // Keep the address in step from the start, so a setting changed while the run list loads is in it.
  let timer = 0;
  useApp.subscribe((s, prev) => {
    window.clearTimeout(timer);
    if (s.replay) {
      // Opening a recording: write the view being left now, before the recording's frames replace it.
      if (!prev.replay) syncUrl({ ...prev, replay: null });
      return;
    }
    timer = window.setTimeout(syncUrl, 250);
  });

  let latestPtype: InitIso | null = null;
  try {
    const manifest = await fetchManifest();
    app.setManifest(manifest);
    latestPtype = [...manifest.keys()].sort().at(-1) ?? null;
  } catch (err) {
    app.setManifest(null, err instanceof Error ? err.message : String(err));
  }

  const init = url.init ?? latestPtype ?? (await latestHrrrInit());
  const entry = useApp.getState().manifest?.get(init);
  const fhour = url.fhour ?? entry?.forecastHours[0] ?? 1;
  useApp.getState().setInit(init);
  useApp.getState().setFhour(Math.min(fhour, maxFhour(init)));
  syncUrl();
  watchManifest();
}
