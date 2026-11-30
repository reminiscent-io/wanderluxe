import { pointInPolygon, type Ring } from './globeGeo';

/*
 * The shape types and the lookup live apart from the loader so the page can
 * use them without pulling the decoder (or the map data) into its own chunk.
 */

export interface CountryShape {
  name: string;
  /** polygon → ring → [lng, lat], longitudes unwrapped (may run past ±180). */
  polygons: Ring[][];
  /** [west, south, east, north] of the unwrapped rings; a cheap reject before the ring test. */
  bbox: [number, number, number, number];
}

export interface WorldData {
  countries: CountryShape[];
  /** The land outline with no internal borders, as unwrapped open line strings. */
  coastlines: Ring[];
  /** Borders shared by two countries. */
  borders: Ring[];
}

/** The country containing a point, or null over sea and unmapped islands. */
export function countryAt(world: WorldData, lat: number, lng: number): string | null {
  for (const country of world.countries) {
    const [west, south, east, north] = country.bbox;
    if (lat < south || lat > north) continue;
    // An unwrapped shape can sit a whole turn away from the point's longitude.
    for (const shifted of [lng, lng + 360, lng - 360]) {
      if (shifted < west || shifted > east) continue;
      if (country.polygons.some((polygon) => pointInPolygon(shifted, lat, polygon))) {
        return country.name;
      }
    }
  }
  return null;
}
