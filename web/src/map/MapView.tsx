import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { siteUrl } from '../config/dataSources';
import { installTerrainReport } from '../debug/terrainReport';
import { PTYPE_STYLES } from '../config/ptypeStyle';
import { useApp, type BoundaryId } from '../state/store';
import { sampleHover, type HoverValue } from './hoverData';
import { placesAt, setPlaces, type PlaceHover } from './schools';
import { BOUNDARY_LAYERS, buildStyle } from './style';
import { setBasemap } from './terrain';
import { useWeatherData } from './useWeatherData';
import { WeatherLayers } from './WeatherLayers';

// The worker is a static file copied by vite.config.ts.
maplibregl.setWorkerUrl(siteUrl('maplibre/maplibre-gl-worker.mjs'));

const INITIAL_VIEW = { center: [-96.5, 41.5] as [number, number], zoom: 4.4 };

export function MapView() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [layers, setLayers] = useState<WeatherLayers | null>(null);
  const [view, setView] = useState({ zoom: INITIAL_VIEW.zoom, lat: INITIAL_VIEW.center[1] });
  const [hover, setHover] = useState<{ lon: number; lat: number; value: HoverValue | null; place: PlaceHover | null } | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  const boundaries = useApp((s) => s.boundaries);
  const point = useApp((s) => s.point);
  const basemap = useApp((s) => s.basemap);
  const places = useApp((s) => s.places);

  useEffect(() => {
    if (!container.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: buildStyle(),
        ...INITIAL_VIEW,
        minZoom: 3,
        maxZoom: 10,
        dragRotate: false,
        pitchWithRotate: false,
        keyboard: false, // arrow keys step through time instead
        attributionControl: { compact: true },
      });
    } catch (err) {
      setMapError('This browser could not start WebGL, which the map needs.');
      console.error(err);
      return;
    }
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map?: maplibregl.Map }).__map = map;
    map.on('error', (e) => console.error('map error:', e.error?.message ?? e));
    // `__terrainReport()` in the console, for the flat-brown terrain that has no known cause yet.
    installTerrainReport(map);
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-right');
    // Custom layers can be added as soon as the style is in place; no need to wait for tiles.
    let current: WeatherLayers | null = null;
    const startLayers = () => {
      current = new WeatherLayers(map);
      setLayers(current);
    };
    map.once('style.load', startLayers);
    // A browser can take the page's graphics context away (after sleep, or when graphics memory is short) and
    // give it back later. MapLibre then rebuilds its own style but not custom layers, which is what every
    // weather layer is: they vanished while the layer menu still said "loaded" (reproduced with
    // WEBGL_lose_context). So let go of the old set when the context goes, and start a new one when the
    // rebuilt style is in place; a new `layers` makes every effect that draws on the map run again.
    let waitingForStyle = false;
    map.on('webglcontextlost', () => {
      current?.retire();
      current = null;
      setLayers(null);
      if (waitingForStyle) return;
      waitingForStyle = true;
      map.once('style.load', () => {
        waitingForStyle = false;
        startLayers();
      });
    });
    // The store's copy of the view is for the interaction recorder. While a recording is played back the
    // view comes from the recording instead (see the effect below), so the map's own moves are not copied.
    const storeView = () => {
      if (useApp.getState().replay) return;
      const c = map.getCenter();
      const r = (x: number, digits: number) => Number(x.toFixed(digits));
      useApp.getState().set({ mapView: { lon: r(c.lng, 4), lat: r(c.lat, 4), zoom: r(map.getZoom(), 2) } });
    };
    storeView();
    map.on('moveend', () => {
      setView({ zoom: map.getZoom(), lat: map.getCenter().lat });
      storeView();
    });
    map.on('click', (e) => {
      // A click on a school opens the sounding at the school, not a few pixels beside it.
      const school = placesAt(map, e.point)?.schoolLngLat;
      useApp.getState().setPoint(school ? { lon: school[0], lat: school[1] } : { lon: e.lngLat.lng, lat: e.lngLat.lat });
    });
    map.on('mousemove', (e) => {
      const value = sampleHover(e.lngLat.lng, e.lngLat.lat);
      const place = placesAt(map, e.point);
      setHover(value || place ? { lon: e.lngLat.lng, lat: e.lngLat.lat, value, place } : null);
    });
    map.on('mouseout', () => setHover(null));
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      mapRef.current = null;
      setLayers(null);
      map.remove();
    };
  }, []);

  useWeatherData(layers, view);

  // Follow the map view of a recording being played back, and go back to the earlier view when it is closed.
  useEffect(
    () =>
      useApp.subscribe((s, prev) => {
        if ((s.replay || prev.replay) && s.mapView && s.mapView !== prev.mapView) mapRef.current?.jumpTo({ center: [s.mapView.lon, s.mapView.lat], zoom: s.mapView.zoom });
      }),
    [],
  );

  // Boundary overlay toggles.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layers) return;
    for (const [id, layerIds] of Object.entries(BOUNDARY_LAYERS)) {
      for (const layerId of layerIds) {
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, 'visibility', boundaries[id as BoundaryId] ? 'visible' : 'none');
        }
      }
    }
  }, [boundaries, layers]);

  // Terrain shading and contours. A failure (the elevation tiles or the contour code not loading) leaves the
  // plain basemap in place, so it is reported and otherwise ignored.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layers) return;
    setBasemap(maplibregl, map, basemap).catch((err) => console.error('terrain basemap:', err));
  }, [basemap, layers]);

  // School and district layers. A failure (the archive not loading) leaves the map as it was.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layers) return;
    setPlaces(maplibregl, map, places).catch((err) => console.error('school layers:', err));
  }, [places, layers]);

  // Marker at the selected sounding point.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = point
      ? new maplibregl.Marker({ color: '#012169' }).setLngLat([point.lon, point.lat]).addTo(map)
      : null;
  }, [point, layers]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" aria-label="Forecast map. Click a point to open its sounding." />
      {mapError && <div className="map-error">{mapError}</div>}
      {hover && (
        <div className="hover-readout" aria-hidden="true">
          <div className="hover-coords">
            {hover.lat.toFixed(2)}°, {hover.lon.toFixed(2)}°{!hover.value || hover.value.shown ? '' : ' · no HRRR precip'}
          </div>
          {hover.value && PTYPE_STYLES.map((s, k) => (
            <span key={s.id} style={{ color: s.color }}>
              {s.label} {Math.round(hover.value!.probs[k] * 100)}%
            </span>
          ))}
          {hover.value && <span>Uncertainty {hover.value.u.toFixed(2)}</span>}
          {hover.place && (
            <div className="hover-place">
              {hover.place.school && <span>{hover.place.school}</span>}
              {hover.place.district && <span>{hover.place.district}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
