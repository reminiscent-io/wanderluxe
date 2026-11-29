import { describe, expect, it } from 'vitest';
import {
  MAX_PITCH,
  angularDistance,
  arcLift,
  fromCartesian,
  liftedArc,
  orientationFacing,
  pointInPolygon,
  shortestYawDelta,
  toCartesian,
  unwrapRing,
  type Vec3,
} from './globeGeo';

const TOKYO = { lat: 35.68, lng: 139.69 };
const NEW_YORK = { lat: 40.71, lng: -74.01 };

const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/** Apply yaw about Y then pitch about X, as the scene's Euler order does. */
function rotate(v: Vec3, yaw: number, pitch: number): Vec3 {
  const x = v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw);
  const z = -v[0] * Math.sin(yaw) + v[2] * Math.cos(yaw);
  return [x, v[1] * Math.cos(pitch) - z * Math.sin(pitch), v[1] * Math.sin(pitch) + z * Math.cos(pitch)];
}

describe('toCartesian', () => {
  it('matches the texture layout: north is +Y, longitude 0 is +X, east runs to -Z', () => {
    expect(toCartesian({ lat: 90, lng: 0 })[1]).toBeCloseTo(1);
    expect(toCartesian({ lat: 0, lng: 0 })[0]).toBeCloseTo(1);
    expect(toCartesian({ lat: 0, lng: 90 })[2]).toBeCloseTo(-1);
  });

  it('round-trips through fromCartesian', () => {
    const back = fromCartesian(toCartesian(TOKYO));
    expect(back.lat).toBeCloseTo(TOKYO.lat);
    expect(back.lng).toBeCloseTo(TOKYO.lng);
  });
});

describe('liftedArc', () => {
  it('starts and ends on the surface and rises in between', () => {
    const arc = liftedArc(NEW_YORK, TOKYO, 20);
    expect(arc).toHaveLength(21);
    expect(length(arc[0])).toBeCloseTo(1);
    expect(length(arc[20])).toBeCloseTo(1);
    expect(length(arc[10])).toBeCloseTo(1 + arcLift(angularDistance(NEW_YORK, TOKYO)));
  });

  it('lifts a long haul higher than a short hop, up to a cap', () => {
    expect(arcLift(0.1)).toBeLessThan(arcLift(1));
    expect(arcLift(Math.PI)).toBe(arcLift(10));
  });

  it('returns a degenerate path for identical endpoints', () => {
    expect(liftedArc(TOKYO, TOKYO)).toHaveLength(2);
  });
});

describe('orientationFacing', () => {
  it('turns the point to face the camera on +Z', () => {
    const equator = { lat: 0, lng: 139.69 };
    const { yaw, pitch } = orientationFacing(equator);
    const facing = rotate(toCartesian(equator), yaw, pitch);
    expect(facing[0]).toBeCloseTo(0);
    expect(facing[2]).toBeCloseTo(1);
  });

  it('keeps a northern place in the upper half rather than dead centre', () => {
    const { yaw, pitch } = orientationFacing(TOKYO);
    const facing = rotate(toCartesian(TOKYO), yaw, pitch);
    expect(facing[0]).toBeCloseTo(0);
    expect(facing[1]).toBeGreaterThan(0);
    expect(facing[2]).toBeGreaterThan(0.9);
  });

  it('never tips past the pitch limit', () => {
    expect(orientationFacing({ lat: 89, lng: 0 }).pitch).toBeLessThanOrEqual(MAX_PITCH);
    expect(orientationFacing({ lat: -89, lng: 0 }).pitch).toBeGreaterThanOrEqual(-MAX_PITCH);
  });
});

describe('shortestYawDelta', () => {
  it('goes the short way round', () => {
    expect(shortestYawDelta(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(shortestYawDelta(0, (3 * Math.PI) / 2)).toBeCloseTo(-Math.PI / 2);
    expect(shortestYawDelta(6 * Math.PI + 0.1, 0.2)).toBeCloseTo(0.1);
  });
});

describe('unwrapRing', () => {
  it('leaves an ordinary ring alone', () => {
    const ring = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 0],
    ];
    expect(unwrapRing(ring)).toEqual(ring);
  });

  it('carries a ring across the antimeridian instead of jumping back', () => {
    const ring = [
      [170, 60],
      [179, 60],
      [-175, 62],
      [-170, 65],
      [175, 66],
      [170, 60],
    ];
    expect(unwrapRing(ring).map(([lng]) => lng)).toEqual([170, 179, 185, 190, 175, 170]);
  });
});

describe('pointInPolygon', () => {
  const square = [
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ],
    [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ],
  ];

  it('is true inside the outer ring and false in a hole or outside', () => {
    expect(pointInPolygon(2, 2, square)).toBe(true);
    expect(pointInPolygon(5, 5, square)).toBe(false);
    expect(pointInPolygon(12, 5, square)).toBe(false);
  });
});
