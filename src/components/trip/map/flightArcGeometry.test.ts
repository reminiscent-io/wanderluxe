// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ARC_SEGMENTS, buildArcBuffers, toAnchorFrame } from './flightArcGeometry';
import { arcLiftMeters, arcPath, haversineKm } from './geo';

const JFK = { lat: 40.6413, lng: -73.7781 };
const LHR = { lat: 51.47, lng: -0.4543 };
const NRT = { lat: 35.772, lng: 140.3929 };
const SFO = { lat: 37.6213, lng: -122.379 };

const vertex = (array: Float32Array, v: number) => [array[v * 3], array[v * 3 + 1], array[v * 3 + 2]];

describe('toAnchorFrame', () => {
  it('puts the anchor at the origin', () => {
    const [x, y, z] = toAnchorFrame(JFK, 0, JFK);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(0);
    expect(z).toBeCloseTo(0);
  });

  it('measures true metres near the anchor: east is +x, north is +y, up is +z', () => {
    const [x] = toAnchorFrame({ lat: JFK.lat, lng: JFK.lng + 0.01 }, 0, JFK);
    const [, y] = toAnchorFrame({ lat: JFK.lat + 0.01, lng: JFK.lng }, 0, JFK);
    const [, , z] = toAnchorFrame(JFK, 1000, JFK);
    const east = haversineKm(JFK, { lat: JFK.lat, lng: JFK.lng + 0.01 }) * 1000;
    const north = haversineKm(JFK, { lat: JFK.lat + 0.01, lng: JFK.lng }) * 1000;
    expect(x).toBeGreaterThan(0);
    expect(x / east).toBeCloseTo(1, 2);
    expect(y / north).toBeCloseTo(1, 2);
    expect(z).toBeCloseTo(1000);
  });

  it('stretches height with latitude, as Mercator stretches the ground', () => {
    const [, , atAnchor] = toAnchorFrame({ lat: 0, lng: 0 }, 1000, { lat: 0, lng: 0 });
    const [, , north] = toAnchorFrame({ lat: 60, lng: 0 }, 1000, { lat: 0, lng: 0 });
    expect(atAnchor).toBeCloseTo(1000);
    expect(north).toBeCloseTo(2000, 0);
  });

  it('takes the short way across the antimeridian', () => {
    const [x] = toAnchorFrame({ lat: 0, lng: -179 }, 0, { lat: 0, lng: 179 });
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(300_000);
  });
});

describe('buildArcBuffers', () => {
  const path = arcPath(JFK, LHR);
  const distanceKm = haversineKm(JFK, LHR);
  const buffers = buildArcBuffers(path, distanceKm)!;
  const samples = ARC_SEGMENTS + 1;

  it('lays out two vertices per sample and two triangles per segment', () => {
    expect(buffers.positions).toHaveLength(samples * 2 * 3);
    expect(buffers.sides).toHaveLength(samples * 2);
    expect(buffers.indices).toHaveLength(ARC_SEGMENTS * 6);
    expect(Math.max(...buffers.indices)).toBe(samples * 2 - 1);
  });

  it('touches the ground at both ends and peaks in the middle', () => {
    expect(vertex(buffers.positions, 0)[2]).toBe(0);
    expect(vertex(buffers.positions, (samples - 1) * 2)[2]).toBe(0);

    const mid = vertex(buffers.positions, (ARC_SEGMENTS / 2) * 2);
    // The anchor is the midpoint, so the crest stands right over the origin.
    expect(Math.hypot(mid[0], mid[1])).toBeLessThan(1);
    // Height is true to scale at the anchor's own latitude.
    expect(mid[2]).toBeCloseTo(arcLiftMeters(distanceKm, 0.5), -2);
  });

  it('gives the two edges of each sample opposite sides, flipped on the last', () => {
    expect(buffers.sides[0]).toBe(-1);
    expect(buffers.sides[1]).toBe(1);
    expect(buffers.sides[(samples - 1) * 2]).toBe(1);
    expect(buffers.sides[(samples - 1) * 2 + 1]).toBe(-1);
  });

  it('steers every vertex by a different sample than its own', () => {
    for (let v = 0; v < samples * 2; v += 1) {
      const here = vertex(buffers.positions, v);
      const there = vertex(buffers.neighbours, v);
      expect(Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2])).toBeGreaterThan(0);
    }
  });

  it('runs a transpacific arc eastward without wrapping the long way round', () => {
    const pacific = buildArcBuffers(arcPath(NRT, SFO), haversineKm(NRT, SFO))!;
    let previous = -Infinity;
    for (let i = 0; i < samples; i += 1) {
      const x = vertex(pacific.positions, i * 2)[0];
      expect(x).toBeGreaterThan(previous);
      previous = x;
    }
    // Under half the world wide: it crossed the Pacific, not Asia and the Atlantic.
    const span = vertex(pacific.positions, (samples - 1) * 2)[0] - vertex(pacific.positions, 0)[0];
    expect(span).toBeLessThan(Math.PI * 6371010);
  });

  it('refuses a path with nothing to draw', () => {
    expect(buildArcBuffers([JFK], 100)).toBeNull();
    expect(buildArcBuffers(path, 0)).toBeNull();
  });
});
