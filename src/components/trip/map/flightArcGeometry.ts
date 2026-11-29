import { pointAlong, shortestAngle } from './cameraPath';
import { arcLiftMeters } from './geo';
import type { LatLng } from './stopModel';

/** The sphere radius Google's WebGL overlay maths uses for Web Mercator. */
const EARTH_RADIUS_M = 6371010;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Segments per arc. The lift is a half sine, so this is what keeps the crest round. */
export const ARC_SEGMENTS = 64;

export interface ArcBuffers {
  /** Where the overlay asks the map for a matrix; every position is relative to it. */
  anchor: LatLng;
  /** xyz per vertex, two vertices per sample (one for each edge of the ribbon). */
  positions: Float32Array;
  /** The neighbouring sample each vertex steers by, for the screen-space direction. */
  neighbours: Float32Array;
  /** -1 or +1: which edge of the ribbon the vertex is. */
  sides: Float32Array;
  /** 0..1 along the leg. */
  progress: Float32Array;
  indices: Uint16Array;
}

/** Web Mercator northing of a latitude, in metres on the overlay's sphere. */
function mercatorY(lat: number): number {
  const clamped = Math.max(-85, Math.min(85, lat));
  return EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + toRad(clamped) / 2));
}

/**
 * A point in the frame `transformer.fromLatLngAltitude(anchor)` projects from:
 * metres east, north and up of the anchor, on a Mercator plane scaled to be
 * true at the anchor's latitude.
 *
 * Mercator stretches everything by 1/cos(lat), height included, so an altitude
 * away from the anchor's latitude is rescaled to match. Without that a lifted
 * arc drifts off the altitude the map gives a marker at the same real height.
 */
export function toAnchorFrame(point: LatLng, altitudeM: number, anchor: LatLng): [number, number, number] {
  const scale = Math.cos(toRad(anchor.lat));
  // The short way round from the anchor, so a transpacific arc does not run
  // east across the whole map to reach a point just west of the antimeridian.
  const dLng = shortestAngle(anchor.lng, point.lng);
  const cosLat = Math.cos(toRad(Math.max(-85, Math.min(85, point.lat))));
  return [
    EARTH_RADIUS_M * toRad(dLng) * scale,
    (mercatorY(point.lat) - mercatorY(anchor.lat)) * scale,
    (altitudeM * scale) / cosLat,
  ];
}

/**
 * A flight leg as a ribbon: its ground path, lifted along the same half-sine
 * the traveler marker rides, laid out for a shader that widens it in screen
 * space.
 *
 * Anchored at the leg's midpoint rather than one end: positions are 32-bit
 * floats, and halving the largest coordinate halves the wobble at the far end.
 */
export function buildArcBuffers(path: LatLng[], distanceKm: number): ArcBuffers | null {
  if (path.length < 2 || !(distanceKm > 0)) return null;

  const anchor = pointAlong(path, 0.5);
  const samples: [number, number, number][] = [];
  for (let i = 0; i <= ARC_SEGMENTS; i += 1) {
    const t = i / ARC_SEGMENTS;
    samples.push(toAnchorFrame(pointAlong(path, t), arcLiftMeters(distanceKm, t), anchor));
  }

  const count = samples.length;
  const positions = new Float32Array(count * 2 * 3);
  const neighbours = new Float32Array(count * 2 * 3);
  const sides = new Float32Array(count * 2);
  const progress = new Float32Array(count * 2);

  samples.forEach((sample, i) => {
    const last = i === count - 1;
    // The last sample has no next one, so it steers by the previous sample and
    // swaps its edges: the direction is reversed, and so is "left".
    const neighbour = samples[last ? i - 1 : i + 1];
    for (let edge = 0; edge < 2; edge += 1) {
      const v = i * 2 + edge;
      positions.set(sample, v * 3);
      neighbours.set(neighbour, v * 3);
      sides[v] = (edge === 0 ? -1 : 1) * (last ? -1 : 1);
      progress[v] = i / ARC_SEGMENTS;
    }
  });

  const indices = new Uint16Array((count - 1) * 6);
  for (let i = 0; i < count - 1; i += 1) {
    const a = i * 2;
    indices.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
  }

  return { anchor, positions, neighbours, sides, progress, indices };
}
