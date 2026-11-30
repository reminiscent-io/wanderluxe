import { ATLAS_COLORS } from './atlasTheme';
import type { Ring } from './globeGeo';
import type { WorldData } from './worldShapes';

/** South of this, Natural Earth's Antarctica is a straight artificial edge. */
const POLAR_EDGE = -84;

export interface GlobeTextureOptions {
  /** Texture width in pixels; height is half. */
  width: number;
  visited: Set<string>;
  planned: Set<string>;
}

/**
 * Paint the world as an equirectangular sheet for the sphere to wear.
 *
 * Drawn here rather than shipped as an image so the tones come from the
 * palette, and so the countries someone has been to can be inked in.
 */
export function drawGlobeTexture(
  canvas: HTMLCanvasElement,
  world: WorldData,
  { width, visited, planned }: GlobeTextureOptions,
): void {
  const height = width / 2;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const x = (lng: number) => ((lng + 180) / 360) * width;
  const y = (lat: number) => ((90 - lat) / 180) * height;
  const unit = width / 2048;

  ctx.fillStyle = ATLAS_COLORS.sea;
  ctx.fillRect(0, 0, width, height);

  // Graticule first, so land covers it and it reads as lines on the sea.
  ctx.strokeStyle = ATLAS_COLORS.graticule;
  ctx.lineWidth = 0.8 * unit;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  for (let lng = -180; lng <= 180; lng += 30) {
    ctx.moveTo(x(lng), y(80));
    ctx.lineTo(x(lng), y(-80));
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    ctx.moveTo(0, y(lat));
    ctx.lineTo(width, y(lat));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Rings arrive unwrapped, so one that crosses the antimeridian runs off an
  // edge of the sheet. Tracing it again a world over brings the rest back in
  // on the other side; the canvas clips whatever falls outside.
  const trace = (ring: Ring, close: boolean) => {
    let west = Infinity;
    let east = -Infinity;
    ring.forEach(([lng]) => {
      if (lng < west) west = lng;
      if (lng > east) east = lng;
    });
    const shifts = [0];
    if (east > 180) shifts.push(-360);
    if (west < -180) shifts.push(360);

    shifts.forEach((shift) => {
      ring.forEach(([lng, lat], i) => {
        if (i === 0) ctx.moveTo(x(lng + shift), y(lat));
        else ctx.lineTo(x(lng + shift), y(lat));
      });
      if (close) ctx.closePath();
    });
  };

  world.countries.forEach((country) => {
    ctx.fillStyle = visited.has(country.name)
      ? ATLAS_COLORS.visited
      : planned.has(country.name)
        ? ATLAS_COLORS.planned
        : ATLAS_COLORS.land;
    ctx.beginPath();
    country.polygons.forEach((polygon) => polygon.forEach((ring) => trace(ring, true)));
    ctx.fill('evenodd');
  });

  // Natural Earth stops Antarctica at about 85°S with a ruled bottom edge.
  // Carry the land to the pole, and keep that edge out of the coast stroke
  // below, or the pole wears a sea-coloured cap with a ring round it.
  ctx.fillStyle = ATLAS_COLORS.land;
  ctx.fillRect(0, y(POLAR_EDGE), width, height - y(POLAR_EDGE));

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.strokeStyle = ATLAS_COLORS.coast;
  ctx.globalAlpha = 0.16;
  ctx.lineWidth = 0.9 * unit;
  ctx.beginPath();
  world.borders.forEach((line) => trace(line, false));
  ctx.stroke();

  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1.5 * unit;
  ctx.beginPath();
  world.coastlines.forEach((line) => {
    if (line.every(([, lat]) => lat > POLAR_EDGE)) {
      trace(line, false);
      return;
    }
    // Split the line wherever it runs along the polar edge.
    let run: Ring = [];
    line.forEach((point) => {
      if (point[1] > POLAR_EDGE) {
        run.push(point);
      } else {
        if (run.length > 1) trace(run, false);
        run = [];
      }
    });
    if (run.length > 1) trace(run, false);
  });
  ctx.stroke();
  ctx.globalAlpha = 1;
}
