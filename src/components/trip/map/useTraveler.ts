import { useEffect, useMemo } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { MAP_COLORS } from './mapTheme';
import type { LatLng } from './stopModel';

export interface TravelerHandle {
  /**
   * Put the traveler at `pos` and ink the leg behind it. `altitudeM` lifts the
   * dot off the ground on a vector map; pass 0 anywhere else.
   */
  update(pos: LatLng, pathSoFar: LatLng[], altitudeM?: number): void;
  /** The leg is done: drop the dot, keep the ink so the reader sees how they got here. */
  arrive(): void;
  /** Remove both. */
  clear(): void;
}

type MapsNamespace = typeof google.maps;

/** Resolved per call, never cached: the Maps script can land after first render. */
function mapsNamespace(): MapsNamespace | null {
  return (globalThis as { google?: { maps?: MapsNamespace } }).google?.maps ?? null;
}

const INK_WEIGHT = 5;
/** Above every route line (≤ 5), below the stop markers. */
const INK_Z_INDEX = 8;
const TRAVELER_Z_INDEX = 50;

/**
 * Owns the two map objects that move every frame of a leg.
 *
 * Deliberately outside React: a leg runs at the display's frame rate, and
 * routing each frame through state would re-render every marker and polyline on
 * the map sixty times a second to move one dot.
 */
class Traveler implements TravelerHandle {
  private marker: google.maps.marker.AdvancedMarkerElement | null = null;
  private ink: google.maps.Polyline | null = null;
  /** Set when the Maps API rejects something, so one failure cannot stall the tour. */
  private broken = false;

  constructor(private readonly map: google.maps.Map) {}

  update(pos: LatLng, pathSoFar: LatLng[], altitudeM = 0): void {
    const maps = mapsNamespace();
    if (!maps || this.broken) return;

    try {
      if (maps.Polyline) {
        this.ink ??= new maps.Polyline({
          strokeColor: MAP_COLORS.bronze,
          strokeOpacity: 0.95,
          strokeWeight: INK_WEIGHT,
          zIndex: INK_Z_INDEX,
          clickable: false,
          geodesic: true,
        });
        this.ink.setPath(pathSoFar);
        if (this.ink.getMap() !== this.map) this.ink.setMap(this.map);
      }

      const Marker = maps.marker?.AdvancedMarkerElement;
      if (Marker) {
        if (!this.marker) {
          const dot = document.createElement('div');
          dot.className = 'wl-traveler';
          dot.setAttribute('aria-hidden', 'true');
          this.marker = new Marker({ content: dot, zIndex: TRAVELER_Z_INDEX });
        }
        this.marker.position =
          altitudeM > 0 ? { lat: pos.lat, lng: pos.lng, altitude: altitudeM } : { lat: pos.lat, lng: pos.lng };
        if (this.marker.map !== this.map) this.marker.map = this.map;
      }
    } catch (error) {
      // The tour itself (camera, selection) does not depend on the traveler;
      // losing the dot is better than a rejected frame freezing playback.
      this.broken = true;
      console.warn('Map traveler disabled:', error);
      this.clear();
    }
  }

  arrive(): void {
    if (this.marker) this.marker.map = null;
  }

  clear(): void {
    if (this.marker) this.marker.map = null;
    if (this.ink) this.ink.setMap(null);
  }
}

const INERT: TravelerHandle = { update() {}, arrive() {}, clear() {} };

/**
 * The traveler for one map. Stable for the map's lifetime, and inert until the
 * map exists — callers never need to null-check it.
 */
export function useTraveler(map: google.maps.Map | null): TravelerHandle {
  // AdvancedMarkerElement lives in the marker library; asking for it here means
  // the traveler never depends on some other marker having loaded it first.
  useMapsLibrary('marker');

  const traveler = useMemo<TravelerHandle>(() => (map ? new Traveler(map) : INERT), [map]);
  useEffect(() => () => traveler.clear(), [traveler]);

  return traveler;
}
