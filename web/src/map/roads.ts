/**
 * Roads from the OpenFreeMap basemap tiles (OpenMapTiles schema), drawn in five tiers that appear in turn as
 * the map zooms in: interstates, US highways, state highways, county roads and arterials, then collector
 * streets.
 *
 * No road data is bundled or hosted: the lines come from the `transportation` source layer and the labels
 * from `transportation_name`, both in the basemap tiles the map already loads. MapLibre fetches only the
 * tiles in view and drops old ones from its cache, so memory stays bounded at every zoom.
 *
 * The tier comes from the route `network` tag where the tiles carry one (`us-interstate`, `us-highway`,
 * `us-state`), because the road `class` does not say which kind of route a road is: a US or state route
 * can be a motorway, a trunk or a primary road. Checked against Denver-area tiles at zooms 5 to 12 in
 * November 2026. What the tiles hold sets a floor under each tier: motorways from zoom 4, trunk roads
 * from 6, primary from 8, secondary from about 10, tertiary from about 11.
 */
import type { ExpressionSpecification, LayerSpecification, Map as MlMap } from 'maplibre-gl';

export const ROAD_COLOR = '#808080';
const CASING_COLOR = '#ffffff';
const NAME_COLOR = '#4a4a4a';
const ROAD_FONT = 'Noto Sans Regular';
const SHIELD_FONT = 'Noto Sans Bold';

const SOURCE = { source: 'basemap', 'source-layer': 'transportation' } as const;
const NAME_SOURCE = { source: 'basemap', 'source-layer': 'transportation_name' } as const;

/** For expressions built in loops, which TypeScript cannot match to the style spec's tuple types. */
const ex = (v: unknown) => v as ExpressionSpecification;

const ROUTE_NETWORKS = ['us-interstate', 'us-highway', 'us-state'];
/** Classes a numbered route can have. */
const ROUTE_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const network = ['coalesce', ['get', 'network'], ''] as ExpressionSpecification;
const cls = ['get', 'class'] as ExpressionSpecification;
const notRamp = ['!=', ['coalesce', ['get', 'ramp'], 0], 1] as ExpressionSpecification;
const isRamp = ['==', ['coalesce', ['get', 'ramp'], 0], 1] as ExpressionSpecification;
const classIn = (...classes: string[]) => ['in', cls, ['literal', classes]] as ExpressionSpecification;
const networkIs = (n: string) => ['==', network, n] as ExpressionSpecification;
const noRouteNetwork = ['!', ['in', network, ['literal', ROUTE_NETWORKS]]] as ExpressionSpecification;

interface Tier {
  id: string;
  /** Zoom the tier starts to fade in at; it is fully drawn `fade` zoom levels later (default half a level). */
  minzoom: number;
  fade?: number;
  filter: ExpressionSpecification;
  /** Line width in pixels at each zoom stop. */
  width: [number, number][];
  /** Draw a thin white edge under the line, so it stays readable over the weather fills. */
  casing: boolean;
}

/** Least important first: later layers draw on top. */
const TIERS: Tier[] = [
  {
    // Tertiary roads without a route number: a city's collector streets and the lesser county roads.
    // Residential streets (OpenMapTiles' `minor` class) are left out: at zoom 13 they are every street
    // in a city, which buried the forecast under a grid of lines and names.
    id: 'roads-streets', minzoom: 11.5, casing: false,
    filter: ['all', classIn('tertiary'), noRouteNetwork, notRamp],
    width: [[11.5, 0.5], [13, 1.3]],
  },
  {
    // Primary and secondary roads without a route number (major county roads, and the arterials of a
    // city, which drawn any earlier fill a city with a grid of lines), plus every ramp once the map is
    // close enough to tell them from the road they join.
    id: 'roads-county', minzoom: 9.5, casing: false,
    filter: ['any',
      ['all', classIn('primary', 'secondary'), noRouteNetwork, notRamp],
      ['all', classIn('motorway', 'trunk', 'primary', 'secondary'), isRamp],
    ],
    width: [[9.5, 0.6], [11, 1], [13, 2.2]],
  },
  {
    id: 'roads-state', minzoom: 6.5, casing: true,
    filter: ['all', notRamp, networkIs('us-state'), classIn(...ROUTE_CLASSES)],
    width: [[6.5, 0.7], [8, 1.3], [13, 3]],
  },
  {
    // US routes, and motorways and trunk roads with no route number (toll roads, airport freeways).
    id: 'roads-us', minzoom: 5, casing: true,
    filter: ['all', notRamp, ['any',
      ['all', networkIs('us-highway'), classIn(...ROUTE_CLASSES)],
      ['all', classIn('motorway', 'trunk'), ['!', ['in', network, ['literal', ['us-interstate', 'us-state']]]]],
    ]],
    width: [[5, 0.8], [8, 1.8], [13, 3.6]],
  },
  {
    // From the first zoom the tiles hold roads at all, fading in quickly so the default view (4.4) shows
    // them nearly at full strength.
    id: 'roads-interstate', minzoom: 4, fade: 0.3, casing: true,
    filter: ['all', networkIs('us-interstate'), classIn('motorway', 'trunk'), notRamp],
    width: [[4, 1.1], [8, 2.4], [13, 4.5]],
  },
];

function widthExpr(stops: [number, number][], extra = 0): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], ...stops.flatMap(([z, w]) => [z, w + extra])] as ExpressionSpecification;
}

/** Fades a tier in, so a new class of road does not pop in all at once. */
function fadeIn(t: Tier, full = 1): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], t.minzoom, 0, t.minzoom + (t.fade ?? 0.5), full] as ExpressionSpecification;
}

/**
 * Road line layers, least important tier at the bottom, each tier's white edge directly under its own
 * line. A ramp or side road then stops at the edge of the highway it joins instead of cutting through it.
 */
export function roadLineLayers(): LayerSpecification[] {
  return TIERS.flatMap((t): LayerSpecification[] => {
    const line: LayerSpecification = {
      id: t.id, type: 'line', ...SOURCE, minzoom: t.minzoom, filter: t.filter,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ROAD_COLOR, 'line-width': widthExpr(t.width), 'line-opacity': fadeIn(t) },
    };
    if (!t.casing) return [line];
    const casing: LayerSpecification = {
      id: `${t.id}-casing`, type: 'line', ...SOURCE, minzoom: t.minzoom, filter: t.filter,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CASING_COLOR, 'line-width': widthExpr(t.width, 1.4), 'line-opacity': fadeIn(t, 0.85) },
    };
    return [casing, line];
  });
}

/**
 * Route signs, from the tiles' route list rather than the road's own `ref`: a road carrying several routes
 * (West Colfax is US 40 and US 287; US 6 and US 85 share a road west of Denver) lists each one as
 * `route_1_network`/`route_1_ref`, `route_2_…` and so on, and gets a sign for each, side by side. Networks
 * are OSM's: `US:I` for interstates, `US:US` for US routes, `US:XX` (a state's two letters) for state routes.
 * Others (`US:I:Business:Loop`, `US:CO:E470`, `US:NHS High Priority Corridors`) get no sign, nor does a
 * route listed without a number, which the tiles do at lower zooms.
 *
 * Each sign shape (drawn by `drawMarker`) comes in a width for one- and two-digit numbers and a wider one
 * for three digits; the number is map text laid over it, so one image per shape and width serves every
 * route. Every image is the same width (`SIGN_CANVAS`), because MapLibre spaces line labels by their
 * width: equal widths put every route's sign at the same points along the road, so they line up.
 */
const SIGN_KINDS = [
  // Text offsets (in ems) put the number in the blue body of the interstate shield, below its red crown.
  { kind: 'interstate', minzoom: 6, text: '#ffffff', dy: 0.25 },
  { kind: 'us', minzoom: 7, text: '#1d1d1f', dy: 0.05 },
  { kind: 'state', minzoom: 8, text: '#1d1d1f', dy: 0 },
] as const;

type MarkerKind = (typeof SIGN_KINDS)[number]['kind'];

/** Routes per road given a sign; more than four on one road is vanishingly rare. */
const MAX_ROUTES = 4;
/** Width of every sign image and distance between the centres of neighbouring signs, in CSS pixels. */
const SIGN_CANVAS = 26;
const SIGN_SLOT = 27;

const routeNetwork = (k: number) => ['coalesce', ['get', `route_${k}_network`], ''] as ExpressionSpecification;
const routeRef = (k: number) => ['to-string', ['coalesce', ['get', `route_${k}_ref`], '']] as ExpressionSpecification;
const threeDigits = (k: number) => ['>=', ['length', routeRef(k)], 3] as ExpressionSpecification;

/** 'interstate', 'us', 'state' or '' (no sign) for route k. */
function routeKind(k: number): ExpressionSpecification {
  const net = routeNetwork(k);
  return ['case',
    ['==', net, 'US:I'], 'interstate',
    ['==', net, 'US:US'], 'us',
    ['all', ['==', ['slice', net, 0, 3], 'US:'], ['==', ['length', net], 5]], 'state',
    '',
  ] as ExpressionSpecification;
}

/** Route k has a number of at most three characters and a kind signed at this zoom. */
function signed(k: number, kinds: readonly MarkerKind[]): ExpressionSpecification {
  const ref = routeRef(k);
  return ['all', ['!=', ref, ''], ['<=', ['length', ref], 3], ['in', routeKind(k), ['literal', [...kinds]]]] as ExpressionSpecification;
}

const kindsFrom = (zoom: number) => SIGN_KINDS.filter((s) => s.minzoom <= zoom).map((s) => s.kind);
/** Whole zooms at which another kind of sign starts. */
const SIGN_ZOOMS = [...new Set(SIGN_KINDS.map((s) => s.minzoom))].sort((x, y) => x - y);

/**
 * Where route k's sign goes among the signs on its road, as a slot from -(n-1) to n-1 in steps of 2 for n
 * signs, so a group is centred on the road. Only routes signed at `zoom` count.
 */
function slot(k: number, zoom: number): ExpressionSpecification {
  const kinds = kindsFrom(zoom);
  const one = (j: number) => ['case', signed(j, kinds), 1, 0];
  const before = ['+', 0, 0, ...Array.from({ length: k - 1 }, (_, j) => one(j + 1))];
  const count = ['+', 0, 0, ...Array.from({ length: MAX_ROUTES }, (_, j) => one(j + 1))];
  return ex(['-', ['*', 2, before], ['-', count, 1]]);
}

/** `[x, y]` per slot, picked by a `match` (offsets cannot be computed into an array). */
function bySlot(k: number, zoom: number, at: (slot: number) => [number, number]): ExpressionSpecification {
  const cases: unknown[] = [];
  for (let s = -(MAX_ROUTES - 1); s <= MAX_ROUTES - 1; s++) cases.push(s, ['literal', at(s)]);
  return ['match', slot(k, zoom), ...cases, ['literal', [0, 0]]] as ExpressionSpecification;
}

/** A zoom-stepped value: `build(z)` from each zoom a new kind of sign starts. */
function byZoom(build: (zoom: number) => ExpressionSpecification): ExpressionSpecification {
  const [first, ...rest] = SIGN_ZOOMS;
  return ['step', ['zoom'], build(first), ...rest.flatMap((z) => [z, build(z)])] as ExpressionSpecification;
}

function signLayer(k: number): LayerSpecification {
  const kind = routeKind(k);
  const size = (big: boolean) => (big ? 9 : 10);
  // The sign moves by half a slot per step; the number moves with it, in ems of its own size.
  const textOffset = (zoom: number) => ['match', kind,
    ...SIGN_KINDS.flatMap((s) => [s.kind, ['case', threeDigits(k),
      bySlot(k, zoom, (n) => [(n * SIGN_SLOT) / 2 / size(true), s.dy]),
      bySlot(k, zoom, (n) => [(n * SIGN_SLOT) / 2 / size(false), s.dy]),
    ]]),
    ['literal', [0, 0]],
  ] as ExpressionSpecification;
  // Interstates from zoom 6, US routes from 7, state routes from 8 (zoom in a filter is read at whole zooms).
  const allowed = ['any', ...SIGN_KINDS.map((s) => ['all', ['==', kind, s.kind], ['>=', ['zoom'], s.minzoom]])];
  return {
    id: `roads-shield-${k}`, type: 'symbol', ...NAME_SOURCE, minzoom: SIGN_ZOOMS[0],
    filter: ex(['all', signed(k, SIGN_KINDS.map((s) => s.kind)), allowed]),
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 6, 250, 13, 450],
      'text-field': routeRef(k),
      'text-font': [SHIELD_FONT],
      'text-size': ['case', threeDigits(k), size(true), size(false)],
      'text-offset': byZoom(textOffset),
      'text-rotation-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
      'icon-image': ['concat', 'shield-', kind, '-', ['case', threeDigits(k), '3', '2']],
      // No padding around a sign: with MapLibre's default 2 pixels, neighbouring signs of one road
      // (SIGN_SLOT apart) overlapped and every sign after the first was dropped.
      'icon-padding': 0,
      'icon-offset': byZoom((zoom) => bySlot(k, zoom, (n) => [(n * SIGN_SLOT) / 2, 0])),
    },
    paint: { 'text-color': ex(['match', kind, ...SIGN_KINDS.flatMap((s) => [s.kind, s.text]), '#1d1d1f']) },
  };
}

/** Street and road names along the line, then the route signs on top. */
export function roadLabelLayers(): LayerSpecification[] {
  const names = (id: string, minzoom: number, filter: ExpressionSpecification): LayerSpecification => ({
    id, type: 'symbol', ...NAME_SOURCE, minzoom, filter,
    layout: {
      'symbol-placement': 'line',
      'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
      'text-font': [ROAD_FONT],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 13, 11.5],
      'text-max-angle': 30,
      'symbol-spacing': 300,
    },
    paint: { 'text-color': NAME_COLOR, 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.4 },
  });
  return [
    names('roads-names-streets', 12, classIn('tertiary')),
    names('roads-names', 11, classIn('primary', 'secondary')),
    // Freeways and expressways with no route sign (E-470, airport freeways) are named instead. Only the
    // name: unnamed motorway pieces carry exit numbers in `ref`.
    names('roads-names-freeways', 10, ['all', classIn('motorway', 'trunk'), noRouteNetwork, ['has', 'name']] as ExpressionSpecification),
    // Route 1 on top, so it is placed first and keeps its place where signs would collide.
    ...Array.from({ length: MAX_ROUTES }, (_, j) => signLayer(MAX_ROUTES - j)),
  ];
}

/** Every road layer id, for the Roads toggle in the layer menu. */
export const ROAD_LAYER_IDS: string[] = [...roadLineLayers(), ...roadLabelLayers()].map((l) => l.id);

/** Marker size in CSS pixels, by kind and by digits ('2' for one or two, '3' for three). */
const MARKER_SIZE: Record<MarkerKind, Record<'2' | '3', [number, number]>> = {
  interstate: { '2': [20, 20], '3': [25, 20] },
  us: { '2': [20, 20], '3': [25, 20] },
  state: { '2': [22, 17], '3': [26, 17] },
};

/** An SVG path, the transform its template applies to it, and the template's size. */
interface SignPath {
  d: string;
  /** SVG `matrix(a b c d e f)`. */
  m?: [number, number, number, number, number, number];
}

/**
 * Sign outlines from the MUTCD-based templates on Wikimedia Commons (public domain): `I-blank.svg` and
 * `I-blank wide.svg` (M1-1, Interstate route sign), `US blank.svg` and `US blank wide.svg` (M1-4, US route
 * sign), each 600 or 750 by 600 units. The interstate shield has three points along its top (both corners
 * and the middle) with a scallop between each, sides that bulge out beyond the top corners, and a point
 * at the bottom; the US shield sits in a black square with clipped upper corners, a centre point at the
 * top, a waist and a point at the bottom. The "INTERSTATE" lettering is left out: at 20 pixels it would be
 * under two pixels tall.
 */
const SIGNS: Record<'interstate' | 'us', Record<'2' | '3', { size: [number, number]; outline: SignPath; parts: (SignPath & { fill: string })[]; background?: SignPath }>> = {
  interstate: {
    '2': {
      size: [600, 600],
      outline: {
        d: 'M 80.75293,0 C 115.42871,10.583496 152.23779,16.276856 190.37695,16.276856 C 228.51563,16.276856 265.32422,10.583496 300,0.0004883 C 334.67578,10.583496 371.48438,16.276856 409.62305,16.276856 C 447.76172,16.276856 484.57129,10.583496 519.24707,0 C 569.8125,63.908203 600,144.67822 600,232.5 C 600,413.92383 471.16992,565.25391 300,599.99902 C 128.83008,565.25391 0,413.92383 0,232.5 C 0,144.67822 30.187988,63.907715 80.75293,0 z',
        m: [0.9983361, 0, 0, 0.9983377, 0.4991681, 0.4986858],
      },
      parts: [
        {
          fill: '#003f87',
          d: 'M 15,232.5 C 15,200.521 19.169434,169.51611 26.994629,139.99902 L 573.00586,139.99902 C 580.83008,169.51611 585,200.521 585,232.5 C 585,405.60547 462.82617,550.17188 300,584.67676 C 137.17432,550.17188 15,405.60547 15,232.5 z',
          m: [1.0070935, 0, 0, 1.0102847, -2.1280324, -3.66885],
        },
        {
          fill: '#af1e2d',
          d: 'M 31.324219,124.99902 C 43.579102,85.77832 62.362793,49.44043 86.402832,17.259766 C 119.50439,26.392578 154.37061,31.272461 190.37695,31.272461 C 228.4375,31.272461 265.22461,25.820801 300,15.654785 C 334.77539,25.820801 371.5625,31.272461 409.62305,31.272461 C 445.62891,31.272461 480.49609,26.392578 513.59766,17.259766 C 537.63672,49.44043 556.4209,85.77832 568.67578,124.99902 L 31.324219,124.99902 z',
          m: [1.0125461, 0, 0, 1.0271486, -3.7638021, -3.1017481],
        },
      ],
    },
    '3': {
      size: [750, 600],
      outline: {
        d: 'M 38.915039,0 C 92.236328,15.525391 148.625,23.849609 206.95801,23.849609 C 265.29053,23.849609 321.6792,15.525391 375,0.0004883 C 428.32031,15.525391 484.70898,23.849609 543.04199,23.849609 C 601.375,23.849609 657.76367,15.525391 711.08398,0 C 736.06445,54.121094 750,114.3877 750,177.90918 C 750,395.71777 586.16016,575.25391 375,599.99902 C 163.83887,575.25391 0,395.71777 0,177.90918 C 0,114.3877 13.935059,54.121094 38.915039,0 z',
        m: [0.9986685, 0, 0, 0.9986701, 0.4993342, 0.3989609],
      },
      parts: [
        {
          fill: '#003f87',
          d: 'M 15,177.90918 C 15,165.12744 15.584961,152.48242 16.729004,139.99902 L 733.27051,139.99902 C 734.41504,152.48242 735,165.12744 735,177.90918 C 735,387.42285 577.85547,560.22852 375,584.89062 C 172.14453,560.22852 15,387.42285 15,177.90918 z',
          m: [1.0056032, 0, 0, 1.0101352, -2.1013651, -3.7019056],
        },
        {
          fill: '#af1e2d',
          d: 'M 47.37793,17.942871 C 98.270019,31.578125 151.76562,38.849121 206.95996,38.849121 C 265.2207,38.849121 321.58936,30.748047 375,15.611328 C 428.41113,30.748047 484.7793,38.849121 543.04004,38.849121 C 598.23438,38.849121 651.73047,31.578613 702.62109,17.942871 C 716.88281,51.567383 726.78516,87.489258 731.61719,124.99902 L 18.381836,124.99902 C 23.214844,87.489258 33.116211,51.567383 47.37793,17.942871 z',
          m: [1.00604, 0, 0, 1.0270828, -2.2645003, -3.152306],
        },
      ],
    },
  },
  us: {
    '2': {
      size: [600, 600],
      background: { d: 'M0,50C0,22.3852539,22.3852539,0,50,0h500c27.6142578,0,50,22.3852539,50,50v500c0,27.6142578-22.3857422,50-50,50H50c-27.6147461,0-50-22.3857422-50-50V50L0,50z' },
      outline: {
        d: 'M300,10.0024414c23.5644531,20.0751953,54.1171875,32.1914063,87.5,32.1914063S451.4355469,30.0751953,475,10l115,115c-21.1621094,30.0805664-33.5878906,66.753418-33.5878906,106.3271484c0,28.4628906,6.4267578,55.4238281,17.9101563,79.5117188C584.2441406,331.6640625,590,355.3945313,590,380c0,88.3671875-71.6328125,160-160,160h-25.1132813C362.5419922,540,324.7509766,559.4951172,300,590c-24.7514648-30.5048828-62.5419922-50-104.8867188-50h-25.1137695c-88.3666992,0-160-71.6328125-160-160c0-24.6054688,5.7563477-48.3359375,15.6787109-69.1611328c11.4824219-24.0878906,17.9101563-51.0488281,17.9101563-79.5117188C43.5883789,191.753418,31.1616211,155.0805664,10,125L125,10c23.5644531,20.0751953,54.1166992,32.1938477,87.5,32.1938477C245.8828125,42.1938477,276.4355469,30.0776367,300,10.0024414z',
      },
      parts: [],
    },
    '3': {
      size: [750, 600],
      background: { d: 'M0,50C0,22.3857422,22.3852539,0,50,0h650c27.6142578,0,50,22.3857422,50,50v500c0,27.6152344-22.3857422,50-50,50H50c-27.6147461,0-50-22.3847656-50-50V50L0,50z' },
      outline: {
        d: 'M375,10.0019531c-36.3276367,22.4638672-79.1499023,35.4287109-125.0004883,35.4287109C204.1494141,45.4306641,161.3271484,32.4638672,125,10L10,125c21.1630859,30.0810547,33.5883789,66.7524414,33.5883789,106.3271484c0,28.5605469-6.472168,55.6088867-18.0288086,79.7587891C15.5854492,331.9560547,9.9995117,355.3261719,9.9995117,380c0,88.3671875,71.6333008,160,160,160h100.1157227C312.4584961,540,350.2485352,559.4941406,375,589.9980469C399.7509766,559.4941406,437.5410156,540,479.8847656,540H580c88.3671875,0,160-71.6328125,160-160c0-24.6738281-5.5839844-48.0439453-15.5605469-68.9140625c-11.5566406-24.1499023-18.0273438-51.1982422-18.0273438-79.7587891C706.4121094,191.7524414,718.8369141,155.0810547,740,125L625,10c-36.328125,22.4638672-79.1503906,35.4306641-125,35.4306641C454.1494141,45.4306641,411.3271484,32.4658203,375,10.0019531z',
      },
      parts: [],
    },
  },
};

/** Fill (and optionally stroke) one template path, in template units. */
function paintPath(ctx: CanvasRenderingContext2D, p: SignPath, fill: string, stroke?: { color: string; width: number }) {
  ctx.save();
  if (p.m) ctx.transform(...p.m);
  const path = new Path2D(p.d);
  ctx.fillStyle = fill;
  ctx.fill(path);
  if (stroke) {
    ctx.lineWidth = stroke.width;
    ctx.strokeStyle = stroke.color;
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }
  ctx.restore();
}

/** Draw one marker at `ratio` device pixels per CSS pixel. */
function drawMarker(kind: MarkerKind, digits: '2' | '3', ratio: number): ImageData | null {
  const [cw, ch] = MARKER_SIZE[kind][digits];
  const w = cw * ratio;
  const h = ch * ratio;
  // Every image is SIGN_CANVAS wide, the sign centred in it (see SIGN_KINDS).
  const canvas = document.createElement('canvas');
  canvas.width = SIGN_CANVAS * ratio;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.translate((canvas.width - w) / 2, 0);
  if (kind === 'state') {
    // The generic state route marker: a white oval with a black edge (each state's own sign differs).
    const line = 1.2 * ratio;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w / 2 - line, h / 2 - line, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = line;
    ctx.strokeStyle = '#1d1d1f';
    ctx.stroke();
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }
  const sign = SIGNS[kind][digits];
  // Leave room for the dark rim drawn outside the interstate outline.
  const pad = kind === 'interstate' ? 0.6 * ratio : 0;
  const scale = Math.min((w - 2 * pad) / sign.size[0], (h - 2 * pad) / sign.size[1]);
  ctx.translate((w - sign.size[0] * scale) / 2, (h - sign.size[1] * scale) / 2);
  ctx.scale(scale, scale);
  if (sign.background) paintPath(ctx, sign.background, '#111111');
  // The interstate sign's white edge needs a dark rim to show against the light map (the template's own
  // hairline outline); the US shield's black square already gives it one.
  paintPath(ctx, sign.outline, '#ffffff', kind === 'interstate' ? { color: '#2b2b2b', width: (1.1 * ratio) / scale } : undefined);
  for (const part of sign.parts) paintPath(ctx, part, part.fill);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Supply the sign images when a tile first needs them. A resolver, not a `styleimagemissing` listener:
 * MapLibre 6 fires that event after it has answered the tile, so an image added there reached only later
 * tiles and the first tile to need each sign showed the number with no sign behind it. The map keeps
 * the resolver for the style it rebuilds after the browser takes the graphics context away.
 */
export function installRoadShields(map: MlMap): void {
  map.setMissingStyleImageResolver((id: string) => {
    const match = /^shield-(interstate|us|state)-(2|3)$/.exec(id);
    if (!match || map.hasImage(id)) return;
    const ratio = 2;
    const data = drawMarker(match[1] as MarkerKind, match[2] as '2' | '3', ratio);
    if (data) map.addImage(id, data, { pixelRatio: ratio });
  });
}
