/**
 * The lines of a recording file (JSON Lines, one event per line, in the order things happened).
 * Units are the app's: deg C, m/s (earth-relative u and v), hPa, metres above ground.
 * tools/ptype_recording.py reads the same format; change SCHEMA_VERSION when a field changes meaning.
 */
import type { BoundaryId, Mode } from '../state/store';
import type { SoundingStats } from '../sounding/stats';

export const SCHEMA_VERSION = 1;

/** Model output classes, in the order of `Prediction.probs`. */
export const CLASSES = ['rain', 'snow', 'icep', 'frzr'] as const;
export type Probs = Record<(typeof CLASSES)[number], number>;

export interface Stamp {
  /** Order of the event in the session, from 0. */
  seq: number;
  /** Wall-clock time, UTC ISO. */
  t: string;
  /** Milliseconds since recording started. */
  ms: number;
}

export interface TimeFields {
  init: string | null;
  fhour: number;
  /** Valid time of the forecast on screen. */
  valid: string | null;
  mode: Mode;
}

export interface LonLat {
  lon: number;
  lat: number;
}

export interface MapViewFields extends LonLat {
  zoom: number;
}

export interface LayerFields {
  activeFields: string[];
  showPtype: boolean;
  showBourgouin: boolean;
  showUncertainty: boolean;
  maskToPrecip: boolean;
  ptypeOpacity: number;
  boundaries: Record<BoundaryId, boolean>;
  basemap: 'plain' | 'terrain';
}

export interface EditOptionFields {
  editSigma: number;
  lockRh: boolean;
}

/** The four editable variables, surface first. */
export interface ProfileVars {
  t: number[];
  td: number[];
  u: number[];
  v: number[];
}

export interface FullProfile extends ProfileVars {
  heights: number[];
  p: number[];
  gridAngle?: number;
}

/** The network's answer for a profile; null where it could not be run. */
export interface PredictionFields {
  probs: Probs | null;
  /** Evidential uncertainty, 0 (confident) to 1 (no evidence). */
  uncertainty: number | null;
}

/**
 * Why a sounding was loaded: `click` on the map; `time`, the forecaster changed the run, hour or mode with
 * the point open; `play`, the animation brought it (only the sounding the animation stopped on, or one
 * edited while it ran, is written); `start`, it was already open when recording began; `refresh`, the
 * data for the run changed.
 */
export type SoundingCause = 'click' | 'time' | 'play' | 'start' | 'refresh';

export type EditSource = 'skewt' | 'hodograph';
export type EditVar = 't' | 'td' | 'wind';

export type EventBody =
  | {
      type: 'session_start';
      schema_version: number;
      session_id: string;
      app_version: string;
      classes: readonly string[];
      viewport: { width: number; height: number };
      user_agent: string;
      time: TimeFields;
      point: LonLat | null;
      map_view: MapViewFields | null;
      layers: LayerFields;
      edit_option: EditOptionFields;
    }
  | ({ type: 'time'; cause: 'user' | 'play' } & TimeFields)
  | ({ type: 'map_view' } & MapViewFields)
  | ({ type: 'layers'; changed: string[] } & LayerFields)
  | { type: 'point'; point: LonLat | null }
  | ({
      type: 'sounding_load';
      sounding_id: number;
      cause: SoundingCause;
      init: string | null;
      fhour: number;
      valid: string | null;
      /** Where the map was clicked. */
      point: LonLat | null;
      /** Centre of the grid cell the sounding came from. */
      cell: LonLat | null;
      profile: FullProfile;
      stats: SoundingStats;
      /**
       * Present only when recording started on a sounding that was already edited: the profile on screen at
       * that moment and the network's answer for it. How it got there was not recorded.
       */
      current?: { after: ProfileVars } & PredictionFields;
    } & PredictionFields)
  | ({ type: 'edit_option' } & EditOptionFields)
  | ({
      type: 'edit';
      edit_id: number;
      sounding_id: number;
      source: EditSource;
      var: EditVar;
      input: 'drag' | 'key';
      /** Index of the level that was grabbed, 0 at the surface. */
      level: number;
      height_m: number;
      p_hPa: number;
      /** Gaussian width in levels over which the change was spread. */
      sigma: number;
      lock_rh: boolean;
      /** Final change at the grabbed level, keyed by variable. */
      delta: Partial<Record<keyof ProfileVars, number>>;
      duration_ms: number;
      /**
       * The gesture as it happened: [ms since it began, d1, d2?], where d is the change at the grabbed level
       * since the gesture began (dT or dTd; du and dv for wind).
       */
      path: number[][];
      /** The whole profile once the gesture ended. */
      after: ProfileVars;
      stats: SoundingStats;
    } & PredictionFields)
  | { type: 'reset'; sounding_id: number }
  | { type: 'session_stop'; n_events: number; duration_ms: number };

export type RecEvent = Stamp & EventBody;
export type EventOf<T extends EventBody['type']> = Extract<RecEvent, { type: T }>;
