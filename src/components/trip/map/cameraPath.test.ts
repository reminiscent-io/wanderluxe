import { describe, it, expect } from 'vitest';
import {
  aimBelow,
  bearing,
  flightDip,
  flightDuration,
  flightZoom,
  offsetPoint,
  pathLengthKm,
  pointAlong,
  shortestAngle,
  slicePath,
  turnToward,
} from './cameraPath';
import { arcPath, haversineKm } from './geo';

const PARIS = { lat: 48.8566, lng: 2.3522 };
const LONDON = { lat: 51.5074, lng: -0.1278 };
const JFK = { lat: 40.6413, lng: -73.7781 };
const TOKYO = { lat: 35.6762, lng: 139.6503 };
const HONOLULU = { lat: 21.3069, lng: -157.8583 };

describe('shortestAngle', () => {
  it('takes the short way round in both directions', () => {
    expect(shortestAngle(10, 30)).toBe(20);
    expect(shortestAngle(30, 10)).toBe(-20);
    expect(shortestAngle(350, 10)).toBe(20);
    expect(shortestAngle(10, 350)).toBe(-20);
  });

  it('crosses the antimeridian rather than circling the globe', () => {
    expect(shortestAngle(170, -170)).toBe(20);
    expect(shortestAngle(-170, 170)).toBe(-20);
  });

  it('resolves a half turn to +180, never -180', () => {
    expect(shortestAngle(0, 180)).toBe(180);
    expect(shortestAngle(90, 270)).toBe(180);
  });
});

describe('turnToward', () => {
  it('reaches a target inside the cap', () => {
    expect(turnToward(10, 50, 70)).toBe(50);
  });

  it('stops at the cap on a reversal, so an out-and-back never spins the map', () => {
    expect(turnToward(0, 180, 70)).toBe(70);
    expect(turnToward(0, 190, 70)).toBe(290);
  });

  it('stays in [0, 360)', () => {
    expect(turnToward(350, 20, 70)).toBe(20);
    expect(turnToward(10, 340, 70)).toBe(340);
  });
});

describe('bearing', () => {
  it('reads the compass points', () => {
    expect(bearing({ lat: 0, lng: 0 }, { lat: 10, lng: 0 })).toBeCloseTo(0, 5);
    expect(bearing({ lat: 0, lng: 0 }, { lat: 0, lng: 10 })).toBeCloseTo(90, 5);
    expect(bearing({ lat: 10, lng: 0 }, { lat: 0, lng: 0 })).toBeCloseTo(180, 5);
    expect(bearing({ lat: 0, lng: 10 }, { lat: 0, lng: 0 })).toBeCloseTo(270, 5);
  });

  it('heads east across the antimeridian from Tokyo to Honolulu', () => {
    const b = bearing(TOKYO, HONOLULU);
    expect(b).toBeGreaterThan(60);
    expect(b).toBeLessThan(120);
  });

  it('is 0 for identical points rather than NaN', () => {
    expect(bearing(PARIS, { ...PARIS })).toBe(0);
  });
});

describe('pointAlong', () => {
  const path = arcPath(PARIS, LONDON);

  it('returns the endpoints at 0 and 1', () => {
    expect(pointAlong(path, 0)).toEqual(path[0]);
    const end = pointAlong(path, 1);
    expect(end.lat).toBeCloseTo(LONDON.lat, 6);
    expect(end.lng).toBeCloseTo(LONDON.lng, 6);
  });

  it('clamps out-of-range fractions', () => {
    expect(pointAlong(path, -1)).toEqual(pointAlong(path, 0));
    expect(pointAlong(path, 2)).toEqual(pointAlong(path, 1));
  });

  it('moves by ground distance, not by sample count', () => {
    // Three samples, the second leg nine times the first.
    const uneven = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
      { lat: 0, lng: 10 },
    ];
    expect(pointAlong(uneven, 0.5).lng).toBeCloseTo(5, 5);
    expect(pointAlong(uneven, 0.1).lng).toBeCloseTo(1, 5);
  });

  it('is half the path length from each end at 0.5', () => {
    const mid = pointAlong(path, 0.5);
    const total = pathLengthKm(path);
    const covered = pathLengthKm(slicePath(path, 0.5));
    expect(covered).toBeCloseTo(total / 2, 3);
    expect(haversineKm(path[0], mid)).toBeLessThan(total / 2 + 0.5);
  });

  it('crosses the antimeridian the short way', () => {
    const pacific = [
      { lat: 0, lng: 170 },
      { lat: 0, lng: -170 },
    ];
    const mid = pointAlong(pacific, 0.5);
    expect(Math.abs(mid.lng)).toBeCloseTo(180, 5);
    expect(pointAlong(pacific, 0.25).lng).toBeCloseTo(175, 5);
    expect(pointAlong(pacific, 0.75).lng).toBeCloseTo(-175, 5);
  });

  it('survives degenerate paths', () => {
    expect(pointAlong([], 0.5)).toEqual({ lat: 0, lng: 0 });
    expect(pointAlong([PARIS], 0.5)).toEqual(PARIS);
    expect(pointAlong([PARIS, { ...PARIS }], 0.5)).toEqual(PARIS);
  });
});

describe('slicePath', () => {
  const path = arcPath(PARIS, JFK);

  it('starts as the first point and ends as the whole path', () => {
    expect(slicePath(path, 0)).toEqual([path[0]]);
    const whole = slicePath(path, 1);
    expect(whole[whole.length - 1].lat).toBeCloseTo(JFK.lat, 6);
    expect(pathLengthKm(whole)).toBeCloseTo(pathLengthKm(path), 6);
  });

  it('always ends exactly on the traveler', () => {
    [0.13, 0.5, 0.77].forEach((t) => {
      const slice = slicePath(path, t);
      const tip = slice[slice.length - 1];
      const at = pointAlong(path, t);
      expect(tip.lat).toBeCloseTo(at.lat, 9);
      expect(tip.lng).toBeCloseTo(at.lng, 9);
    });
  });

  it('grows monotonically', () => {
    const lengths = [0.1, 0.3, 0.6, 0.9].map((t) => pathLengthKm(slicePath(path, t)));
    expect([...lengths].sort((a, b) => a - b)).toEqual(lengths);
  });

  it('does not hand back the caller’s own points', () => {
    const slice = slicePath(path, 0.5);
    expect(slice[0]).not.toBe(path[0]);
  });
});

describe('flightDip', () => {
  const base = { startZoom: 14, endZoom: 14, lat: 48.8, viewportPx: 600 };

  it('is zero for a hop that already fits the viewport', () => {
    // ~1.2 km across Paris at zoom 14 is well inside 600px.
    expect(flightDip({ ...base, distanceKm: 1.2 })).toBe(0);
  });

  it('pulls back further the longer the leg', () => {
    const short = flightDip({ ...base, distanceKm: 340 });
    const long = flightDip({ ...base, distanceKm: 5800 });
    expect(short).toBeGreaterThan(0);
    expect(long).toBeGreaterThan(short);
  });

  it('fits the leg into 80% of the viewport at the top of the dip', () => {
    const distanceKm = 340;
    const dip = flightDip({ ...base, distanceKm });
    const zMid = 14 - dip;
    const metersPerPx = (156543.03392 * Math.cos((48.8 * Math.PI) / 180)) / 2 ** zMid;
    expect((distanceKm * 1000) / metersPerPx).toBeCloseTo(600 * 0.8, 3);
  });

  it('never exceeds nine levels, however far the leg', () => {
    expect(flightDip({ ...base, startZoom: 18, endZoom: 18, distanceKm: 19000 })).toBe(9);
  });

  it('measures from the lower of the two zooms', () => {
    const fromLow = flightDip({ ...base, startZoom: 6, distanceKm: 340 });
    const fromHigh = flightDip({ ...base, distanceKm: 340 });
    expect(fromLow).toBeLessThan(fromHigh);
  });

  it('is zero for nonsense input', () => {
    expect(flightDip({ ...base, distanceKm: 0 })).toBe(0);
    expect(flightDip({ ...base, distanceKm: NaN })).toBe(0);
    expect(flightDip({ ...base, distanceKm: 500, viewportPx: 0 })).toBe(0);
  });
});

describe('flightZoom', () => {
  it('starts and ends on the requested zooms', () => {
    expect(flightZoom(12, 15, 4, 0)).toBe(12);
    expect(flightZoom(12, 15, 4, 1)).toBeCloseTo(15, 9);
  });

  it('bottoms out mid-leg by exactly the dip', () => {
    expect(flightZoom(14, 14, 5, 0.5)).toBeCloseTo(9, 9);
  });

  it('is a plain blend when there is no dip', () => {
    expect(flightZoom(10, 14, 0, 0.25)).toBeCloseTo(11, 9);
  });
});

describe('flightDuration', () => {
  it('keeps today’s 900ms for a hop with no dip', () => {
    expect(flightDuration(0)).toBe(900);
  });

  it('adds time per zoom level, up to a ceiling', () => {
    expect(flightDuration(2)).toBe(900 + 640);
    expect(flightDuration(9)).toBe(3200);
    expect(flightDuration(50)).toBe(3200);
  });

  it('scales with playback speed', () => {
    expect(flightDuration(2, 2)).toBe((900 + 640) / 2);
    expect(flightDuration(0, 0.5)).toBe(1800);
  });

  it('ignores a non-positive speed rather than dividing by it', () => {
    expect(flightDuration(0, 0)).toBe(900);
  });
});

describe('offsetPoint', () => {
  it('lands the stated distance away on the stated bearing', () => {
    const north = offsetPoint(PARIS, 0, 100_000);
    expect(haversineKm(PARIS, north)).toBeCloseTo(100, 1);
    expect(north.lat).toBeGreaterThan(PARIS.lat);
    expect(north.lng).toBeCloseTo(PARIS.lng, 6);

    const east = offsetPoint(PARIS, 90, 100_000);
    expect(haversineKm(PARIS, east)).toBeCloseTo(100, 1);
    expect(bearing(PARIS, east)).toBeCloseTo(90, 0);
  });

  it('wraps across the antimeridian and returns the origin for no distance', () => {
    const east = offsetPoint({ lat: 0, lng: 179.9 }, 90, 50_000);
    expect(east.lng).toBeLessThan(-179);
    expect(offsetPoint(PARIS, 45, 0)).toEqual(PARIS);
  });
});

describe('aimBelow', () => {
  it('aims further along the heading by altitude times tan(tilt)', () => {
    const aim = aimBelow(PARIS, 100_000, 45, 30);
    expect(haversineKm(PARIS, aim)).toBeCloseTo(100, 1);
    expect(bearing(PARIS, aim)).toBeCloseTo(30, 0);

    const steeper = aimBelow(PARIS, 100_000, 60, 30);
    expect(haversineKm(PARIS, steeper)).toBeCloseTo(100 * Math.tan(Math.PI / 3), 0);
  });

  it('aims straight at the ground point on a level map or for something on the ground', () => {
    expect(aimBelow(PARIS, 100_000, 0, 30)).toBe(PARIS);
    expect(aimBelow(PARIS, 0, 45, 30)).toBe(PARIS);
  });
});
