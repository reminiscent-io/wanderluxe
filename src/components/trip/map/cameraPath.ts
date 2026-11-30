import { haversineKm, normalizeLng } from './geo';
import type { LatLng } from './stopModel';

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const clamp01 = (t: number) => clamp(t, 0, 1);

/** Web Mercator ground resolution at the equator, zoom 0, in metres per CSS pixel. */
const METERS_PER_PX_Z0 = 156543.03392;

/** Signed turn from `from` to `to` in degrees, the short way: (-180, 180]. */
export function shortestAngle(from: number, to: number): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return delta === -180 ? 180 : delta;
}

/**
 * Head toward `target` without turning more than `maxTurn` degrees.
 *
 * An out-and-back pair (hotel, dinner, hotel) reverses its bearing on every
 * leg. Snapping the map to each one spins the whole view 180° twice a minute;
 * a capped turn still leans into the direction of travel without the whiplash.
 */
export function turnToward(current: number, target: number, maxTurn: number): number {
  const turn = clamp(shortestAngle(current, target), -maxTurn, maxTurn);
  return (((current + turn) % 360) + 360) % 360;
}

/** Initial great-circle bearing from `a` to `b`, in degrees clockwise from north: [0, 360). */
export function bearing(a: LatLng, b: LatLng): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return 0;

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const EARTH_RADIUS_M = 6371008.8;

/** The point `meters` from `origin` along a great circle that leaves on `bearingDeg`. */
export function offsetPoint(origin: LatLng, bearingDeg: number, meters: number): LatLng {
  if (!(Math.abs(meters) > 0)) return { ...origin };
  const delta = meters / EARTH_RADIUS_M;
  const theta = toRad(bearingDeg);
  const lat1 = toRad(origin.lat);
  const lng1 = toRad(origin.lng);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2),
    );

  return { lat: toDeg(lat2), lng: normalizeLng(toDeg(lng2)) };
}

/**
 * Where a tilted camera must aim, on the ground, to hold a point at
 * `altitudeM` above `ground` in the centre of the view.
 *
 * A tilted camera looks down a slanted line, so something in the air sits
 * over a ground point further along the heading: further by altitude × tan(tilt).
 * Aiming at the ground directly beneath a flying marker instead leaves it
 * above the centre, and at street zoom that is far off the top of the screen.
 */
export function aimBelow(ground: LatLng, altitudeM: number, tiltDeg: number, headingDeg: number): LatLng {
  if (!(altitudeM > 0) || !(tiltDeg > 0)) return ground;
  // tan() runs away toward 90°; the map never tilts that far, but stay finite.
  const reach = altitudeM * Math.tan(toRad(Math.min(tiltDeg, 80)));
  return offsetPoint(ground, headingDeg, reach);
}

/** Linear blend of two nearby points, taking the short way across the antimeridian. */
function lerpPoint(a: LatLng, b: LatLng, f: number): LatLng {
  // Exact at the ends: the traveler must land on the stop's own coordinates,
  // not a float's width beside them.
  if (f <= 0) return { ...a };
  if (f >= 1) return { ...b };

  const lng = a.lng + shortestAngle(a.lng, b.lng) * f;
  return {
    lat: a.lat + (b.lat - a.lat) * f,
    lng: lng >= -180 && lng < 180 ? lng : normalizeLng(lng),
  };
}

/**
 * Where fraction `t` of the path's length falls: the index of the sub-segment
 * and how far along it. Measured by great-circle length, not by sample count,
 * so an unevenly sampled path still moves at constant ground speed.
 */
function locate(path: LatLng[], t: number): { index: number; fraction: number } {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    const d = haversineKm(path[i - 1], path[i]);
    lengths.push(d);
    total += d;
  }
  if (total === 0 || t <= 0) return { index: 0, fraction: 0 };
  // Summed lengths drift by a float's width, so "all of it" is decided here
  // rather than by arithmetic: the leg must end exactly on its last point.
  if (t >= 1) return { index: lengths.length - 1, fraction: 1 };

  let remaining = t * total;
  for (let i = 0; i < lengths.length; i += 1) {
    if (remaining <= lengths[i] || i === lengths.length - 1) {
      return { index: i, fraction: lengths[i] === 0 ? 0 : Math.min(1, remaining / lengths[i]) };
    }
    remaining -= lengths[i];
  }
  return { index: lengths.length - 1, fraction: 1 };
}

/** The point at fraction `t` (0..1) of a sampled path's length. */
export function pointAlong(path: LatLng[], t: number): LatLng {
  if (path.length === 0) return { lat: 0, lng: 0 };
  if (path.length === 1) return { ...path[0] };
  const { index, fraction } = locate(path, t);
  return lerpPoint(path[index], path[index + 1], fraction);
}

/**
 * The part of the path already covered at fraction `t`, ending exactly on the
 * traveler. Feeds the line that inks in behind it.
 */
export function slicePath(path: LatLng[], t: number): LatLng[] {
  if (path.length < 2) return path.map((p) => ({ ...p }));
  const { index, fraction } = locate(path, t);
  const head = path.slice(0, index + 1).map((p) => ({ ...p }));
  if (fraction > 0) head.push(lerpPoint(path[index], path[index + 1], fraction));
  return head;
}

/** Total great-circle length of a sampled path, in kilometres. */
export function pathLengthKm(path: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) total += haversineKm(path[i - 1], path[i]);
  return total;
}

export interface FlightDipInput {
  startZoom: number;
  endZoom: number;
  distanceKm: number;
  /** Latitude the leg is centred on; Mercator stretches the ground with it. */
  lat: number;
  /** The viewport's shorter side, in CSS pixels. */
  viewportPx: number;
}

const MAX_DIP = 9;
/** The leg should span this much of the viewport at the top of the dip. */
const FIT_FRACTION = 0.8;

/**
 * How many zoom levels to pull back mid-leg so the whole leg is on screen at
 * once. Zero for anything that already fits: a walk across town pans exactly as
 * it always did, and only a leg longer than the viewport lifts off.
 */
export function flightDip({ startZoom, endZoom, distanceKm, lat, viewportPx }: FlightDipInput): number {
  const meters = distanceKm * 1000;
  if (!(meters > 0) || !(viewportPx > 0)) return 0;

  // Mercator's stretch runs away toward the poles; hold it at a sane latitude.
  const cosLat = Math.cos(toRad(clamp(lat, -80, 80)));
  const zFit = Math.log2((METERS_PER_PX_Z0 * cosLat * viewportPx * FIT_FRACTION) / meters);
  return clamp(Math.min(startZoom, endZoom) - zFit, 0, MAX_DIP);
}

/** Zoom at fraction `t` of a leg: a straight blend minus a half-sine pull-back. */
export function flightZoom(startZoom: number, endZoom: number, dip: number, t: number): number {
  const c = clamp01(t);
  return startZoom + (endZoom - startZoom) * c - dip * Math.sin(Math.PI * c);
}

const BASE_FLIGHT_MS = 900;
const MS_PER_DIP_LEVEL = 320;
const MAX_FLIGHT_MS = 3200;

/**
 * A longer pull-back needs longer to read, but not linearly forever: past a few
 * seconds a tour stops feeling like travel and starts feeling like waiting.
 */
export function flightDuration(dip: number, speed = 1): number {
  const base = Math.min(MAX_FLIGHT_MS, BASE_FLIGHT_MS + MS_PER_DIP_LEVEL * Math.max(0, dip));
  return base / (speed > 0 ? speed : 1);
}
