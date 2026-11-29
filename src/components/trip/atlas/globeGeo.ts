import type { LatLng } from '../map/stopModel';

export type Vec3 = [number, number, number];

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/**
 * Unit-sphere position in the scene's axes: +Y is north and longitude 0 faces
 * +X, with east running toward -Z. That is the layout three's SphereGeometry
 * gives an equirectangular texture whose left edge is the antimeridian, so a
 * pin placed here lands on the coastline the texture drew.
 */
export function toCartesian(point: LatLng, radius = 1): Vec3 {
  const lat = toRad(point.lat);
  const lng = toRad(point.lng);
  return [
    radius * Math.cos(lat) * Math.cos(lng),
    radius * Math.sin(lat),
    -radius * Math.cos(lat) * Math.sin(lng),
  ];
}

export function fromCartesian(v: Vec3): LatLng {
  const r = Math.hypot(v[0], v[1], v[2]) || 1;
  return {
    lat: toDeg(Math.asin(Math.max(-1, Math.min(1, v[1] / r)))),
    lng: toDeg(Math.atan2(-v[2], v[0])),
  };
}

/** Angle between two points on the sphere, in radians. */
export function angularDistance(a: LatLng, b: LatLng): number {
  const va = toCartesian(a);
  const vb = toCartesian(b);
  const dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/**
 * How far an arc's apex rises above the surface, as a fraction of the globe's
 * radius. Proportional to the leg, so a hop to the next country hugs the paper
 * while a long haul reads as a real flight. Capped: a taller apex swings wide
 * of the globe whenever the arc crosses the limb, and reads as a stray loop.
 */
export function arcLift(omega: number): number {
  return Math.min(0.16, 0.012 + omega * 0.1);
}

/**
 * Points along the great circle from `a` to `b`, lifted off the surface along
 * a sine bump. Identical or antipodal endpoints define no single great circle,
 * so they return a degenerate two-point path the caller can skip.
 */
export function liftedArc(a: LatLng, b: LatLng, samples = 48): Vec3[] {
  const va = toCartesian(a);
  const vb = toCartesian(b);
  const omega = angularDistance(a, b);
  const sinOmega = Math.sin(omega);
  if (sinOmega < 1e-6) return [va, vb];

  const lift = arcLift(omega);
  const out: Vec3[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const ka = Math.sin((1 - t) * omega) / sinOmega;
    const kb = Math.sin(t * omega) / sinOmega;
    const r = 1 + lift * Math.sin(Math.PI * t);
    out.push([
      (va[0] * ka + vb[0] * kb) * r,
      (va[1] * ka + vb[1] * kb) * r,
      (va[2] * ka + vb[2] * kb) * r,
    ]);
  }
  return out;
}

export interface GlobeOrientation {
  /** Rotation about the vertical axis, radians. */
  yaw: number;
  /** Rotation about the horizontal axis, radians. */
  pitch: number;
}

/** The globe never tips far enough to show a pole face-on; it stops reading as a map. */
export const MAX_PITCH = toRad(55);

/**
 * The orientation that turns `point` to face a camera on +Z. Applied as yaw
 * first, then pitch (three's default XYZ Euler order with z = 0).
 *
 * The pitch is eased toward the equator rather than matched exactly: a place
 * at 60°N held dead-centre would show mostly Arctic.
 */
export function orientationFacing(point: LatLng): GlobeOrientation {
  const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, toRad(point.lat) * 0.75));
  return { yaw: -Math.PI / 2 - toRad(point.lng), pitch };
}

/** The signed shortest way from one yaw to another, in (-π, π]. */
export function shortestYawDelta(from: number, to: number): number {
  const twoPi = Math.PI * 2;
  let d = (to - from) % twoPi;
  if (d > Math.PI) d -= twoPi;
  if (d <= -Math.PI) d += twoPi;
  return d;
}

/** A linear ring as [lng, lat] pairs, the GeoJSON order. */
export type Ring = number[][];

/**
 * Ray-casting point-in-ring on raw lng/lat. Natural Earth cuts polygons at the
 * antimeridian, so no ring here ever wraps and planar testing is exact enough
 * for "which country is this city in".
 */
function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** A polygon is an outer ring followed by holes. */
export function pointInPolygon(lng: number, lat: number, polygon: Ring[]): boolean {
  if (polygon.length === 0 || !pointInRing(lng, lat, polygon[0])) return false;
  for (let i = 1; i < polygon.length; i += 1) {
    if (pointInRing(lng, lat, polygon[i])) return false;
  }
  return true;
}

/**
 * Make a ring's longitudes continuous. world-atlas keeps shapes that cross the
 * antimeridian (Russia, Fiji) as one ring whose longitude jumps from +180 to
 * -180; drawn or tested as-is, that jump is a line across the whole map.
 * Unwrapped, the ring simply runs past ±180 and can be drawn a second time one
 * world over.
 */
export function unwrapRing(ring: Ring): Ring {
  let offset = 0;
  return ring.map(([lng, lat], i) => {
    if (i > 0) {
      const step = lng - ring[i - 1][0];
      if (step > 180) offset -= 360;
      else if (step < -180) offset += 360;
    }
    return [lng + offset, lat];
  });
}
