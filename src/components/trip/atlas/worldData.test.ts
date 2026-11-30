// @vitest-environment node
import { describe, expect, it } from 'vitest';
import topology from 'world-atlas/countries-110m.json';
import { decodeWorld } from './worldData';
import { countryAt } from './worldShapes';

const world = decodeWorld(topology);

describe('decodeWorld', () => {
  it('decodes every country with a name and a bounding box', () => {
    expect(world.countries.length).toBeGreaterThan(170);
    expect(world.countries.every((c) => c.name && c.bbox.length === 4)).toBe(true);
    expect(world.coastlines.length).toBeGreaterThan(100);
  });

  it('never leaves a ring jumping across the map', () => {
    const jumps = (line: number[][]) =>
      line.some((point, i) => i > 0 && Math.abs(point[0] - line[i - 1][0]) > 180);
    expect(world.coastlines.some(jumps)).toBe(false);
    expect(world.countries.some((c) => c.polygons.some((p) => p.some(jumps)))).toBe(false);
  });
});

describe('countryAt', () => {
  it('finds the country under a city', () => {
    expect(countryAt(world, 35.68, 139.69)).toBe('Japan');
    expect(countryAt(world, 48.86, 2.35)).toBe('France');
    expect(countryAt(world, -33.87, 151.21)).toBe('Australia');
    expect(countryAt(world, 40.71, -74.01)).toBe('United States of America');
  });

  it('finds Russia on both sides of the antimeridian', () => {
    expect(countryAt(world, 55.75, 37.62)).toBe('Russia');
    expect(countryAt(world, 66.5, -172)).toBe('Russia');
  });

  it('returns null over open sea', () => {
    expect(countryAt(world, 0, -140)).toBeNull();
  });
});
