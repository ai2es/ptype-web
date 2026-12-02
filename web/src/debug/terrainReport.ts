/**
 * A report on the terrain shading's graphics state, for the page's console: `__terrainReport()`.
 *
 * Why it exists: the terrain basemap has twice turned a flat brown with the contours still drawn (Chrome and
 * Safari, 2026-11-30 and 2026-12-02), and stayed that way until the page was reloaded. That is what MapLibre
 * draws when a tile's prepared shading texture is empty. It could be reproduced by hand (emptying those
 * textures, or pointing the shading's vertex layout at the wrong buffer) but not by using the site, so what
 * sets it off is unknown. This gathers, from the broken page itself, the facts that would tell the causes
 * apart. It reads MapLibre's private fields, so every step is guarded and reports what it could not read.
 *
 * It changes nothing that is drawn: bindings it touches are put back and MapLibre is told to re-apply its state.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

type Loose = Record<string, unknown>;

interface ShadeTile {
  dem?: unknown;
  needsHillshadePrepare?: boolean;
  fbo?: { framebuffer: WebGLFramebuffer; width?: number; height?: number };
}

/** Run `step`, or record why it could not run. */
function attempt<T>(errors: string[], label: string, step: () => T): T | null {
  try {
    return step();
  } catch (err) {
    errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** The elevation tiles MapLibre holds for the shading layer, wherever this version keeps them. */
function shadeTiles(map: MapLibreMap): ShadeTile[] {
  const managers = (map.style as unknown as { tileManagers?: Record<string, Loose> }).tileManagers;
  const manager = managers?.['terrain-dem'];
  if (!manager) return [];
  let best: ShadeTile[] = [];
  for (const value of Object.values(manager)) {
    if (!value || typeof value !== 'object') continue;
    const holder = (value as Loose)._tiles ?? value;
    const found = Object.values(holder as Loose).filter((t): t is ShadeTile => !!t && typeof t === 'object' && 'needsHillshadePrepare' in t);
    if (found.length > best.length) best = found;
  }
  return best;
}

export function terrainReport(map: MapLibreMap): Record<string, unknown> {
  const errors: string[] = [];
  const painter = map.painter as unknown as Loose & { context: { gl: WebGL2RenderingContext; setDirty(): void } };
  const gl = painter.context.gl;
  const report: Record<string, unknown> = {
    when: new Date().toISOString(),
    userAgent: navigator.userAgent,
    zoom: Number(map.getZoom().toFixed(2)),
    center: map.getCenter().toArray().map((v) => Number(v.toFixed(3))),
    canvas: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    contextLost: gl.isContextLost(),
    glError: gl.getError(),
    shadeLayer: map.getLayer('terrain-shade') ? map.getLayoutProperty('terrain-shade', 'visibility') ?? 'visible' : 'missing',
    layers: map.getLayersOrder(),
  };
  report.renderer = attempt(errors, 'renderer', () => {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });

  // Each tile: has it elevation data, has its shading been prepared, and is the prepared texture empty?
  report.tiles = attempt(errors, 'tiles', () => {
    const tiles = shadeTiles(map);
    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const pixel = new Uint8Array(4);
    let prepared = 0;
    let empty = 0;
    const samples: number[][] = [];
    for (const tile of tiles) {
      if (!tile.fbo) continue;
      prepared++;
      gl.bindFramebuffer(gl.FRAMEBUFFER, tile.fbo.framebuffer);
      const size = tile.fbo.width ?? 258;
      // A prepared texture holds slopes around mid-grey; all zeros means nothing was drawn into it.
      let blank = true;
      for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.6]]) {
        gl.readPixels(Math.floor(size * fx), Math.floor(size * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (pixel[0] !== 0 || pixel[1] !== 0) blank = false;
        if (samples.length < 6) samples.push([...pixel]);
      }
      if (blank) empty++;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    return { held: tiles.length, withElevation: tiles.filter((t) => t.dem).length, waitingToPrepare: tiles.filter((t) => t.needsHillshadePrepare).length, prepared, empty, samples };
  });

  // The vertex layouts MapLibre recorded for drawing a tile quad (the shading's is among them): do they
  // still point at MapLibre's own quad buffers?
  report.quadLayouts = attempt(errors, 'quadLayouts', () => {
    const quad = (painter.rasterBoundsBuffer as { buffer: WebGLBuffer } | undefined)?.buffer;
    const indices = (painter.quadTriangleIndexBuffer as { buffer: WebGLBuffer } | undefined)?.buffer;
    const segments = (painter.rasterBoundsSegments as { segments?: { vaos?: Record<string, { vao: WebGLVertexArrayObject | null }> }[] } | undefined)?.segments ?? [];
    const previous = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const out: Record<string, unknown> = { boundOutsideFrame: previous !== null };
    for (const segment of segments) {
      for (const [key, layout] of Object.entries(segment.vaos ?? {})) {
        if (!layout.vao) continue;
        gl.bindVertexArray(layout.vao);
        const attributes = [];
        for (let i = 0; i < 4; i++) {
          if (!gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED)) continue;
          const buffer = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
          attributes.push({ index: i, isQuad: buffer === quad, alive: buffer ? gl.isBuffer(buffer) : false, size: gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_SIZE), divisor: gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_DIVISOR) });
        }
        const element = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
        out[key] = { attributes, indicesAreQuad: element === indices, indicesAlive: element ? gl.isBuffer(element) : false };
      }
    }
    gl.bindVertexArray(previous);
    return out;
  });

  attempt(errors, 'restore', () => {
    painter.context.setDirty();
    map.triggerRepaint();
  });
  report.glErrorAfter = gl.getError();
  if (errors.length > 0) report.couldNotRead = errors;
  return report;
}

/** Make `__terrainReport()` available in the page's console; it prints the report as text to copy. */
export function installTerrainReport(map: MapLibreMap): void {
  (window as unknown as { __terrainReport?: () => string }).__terrainReport = () => {
    const text = JSON.stringify(terrainReport(map));
    console.log(text);
    return text;
  };
}
