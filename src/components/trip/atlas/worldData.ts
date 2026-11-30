import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { unwrapRing, type Ring } from './globeGeo';
import type { CountryShape, WorldData } from './worldShapes';

function bboxOf(polygons: Ring[][]): CountryShape['bbox'] {
  let west = 180;
  let south = 90;
  let east = -180;
  let north = -90;
  polygons.forEach((polygon) =>
    polygon[0]?.forEach(([lng, lat]) => {
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }),
  );
  return [west, south, east, north];
}

export function decodeWorld(topology: Topology): WorldData {
  const countriesObject = topology.objects.countries as GeometryCollection<{ name?: string }>;
  const collection = feature(topology, countriesObject);

  const countries: CountryShape[] = [];
  collection.features.forEach((f) => {
    const g = f.geometry;
    if (!g) return;
    const raw =
      g.type === 'Polygon'
        ? [g.coordinates as Ring[]]
        : g.type === 'MultiPolygon'
          ? (g.coordinates as Ring[][])
          : [];
    if (raw.length === 0) return;
    const polygons = raw.map((polygon) => polygon.map(unwrapRing));
    countries.push({ name: f.properties?.name ?? '', polygons, bbox: bboxOf(polygons) });
  });

  return {
    countries,
    coastlines: (
      mesh(topology, topology.objects.land as GeometryCollection).coordinates as Ring[]
    ).map(unwrapRing),
    borders: (mesh(topology, countriesObject, (a, b) => a !== b).coordinates as Ring[]).map(
      unwrapRing,
    ),
  };
}

let cached: Promise<WorldData> | null = null;

/**
 * Natural Earth at 1:110m, about 39 KB gzipped. Coarse on purpose: the globe
 * is a few hundred pixels across, and the next step up is six times the bytes.
 * Islands below that scale (Bali, the Maldives) have no outline, so a pin
 * there sits on open sea and shades no country.
 */
export function loadWorld(): Promise<WorldData> {
  if (!cached) {
    cached = import('world-atlas/countries-110m.json')
      .then((m) => decodeWorld(m.default))
      .catch((error) => {
        cached = null;
        throw error;
      });
  }
  return cached;
}
