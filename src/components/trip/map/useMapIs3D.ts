import { useCallback, useSyncExternalStore } from 'react';

const noop = () => {};

function useMapEventValue(
  map: google.maps.Map | null,
  eventName: string,
  read: (map: google.maps.Map) => boolean,
): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!map) return noop;
      const listener = map.addListener(eventName, onChange);
      return () => listener.remove();
    },
    [map, eventName],
  );

  return useSyncExternalStore(
    subscribe,
    () => (map ? read(map) : false),
    () => false,
  );
}

/**
 * Maps whose rendering type can be believed. A map answers VECTOR from the
 * moment it is created, optimistically, and only drops to RASTER some hundreds
 * of milliseconds later if WebGL turns out to be unavailable (measured against
 * the live API). Acting on the first answer attaches 3D layers to a map that is
 * about to become flat.
 */
const settledMaps = new WeakSet<google.maps.Map>();
/** A reused map instance may never fire `tilesloaded` again; do not wait for ever. */
const SETTLE_TIMEOUT_MS = 2500;

/**
 * True only while the live map is really rendering as a vector map.
 *
 * Asking for `renderingType="VECTOR"` is a request, not a guarantee: a browser
 * without WebGL falls back to raster, where tilt, heading and marker altitude
 * are silently ignored. Everything 3D keys off this, so a fallback map behaves
 * exactly like the flat one it replaced. It stays false until the map's first
 * tiles are in, because the type it reports before then is a hope. A map
 * without the method (older API, test stub) reads as raster.
 */
export function useMapIs3D(map: google.maps.Map | null): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!map) return noop;
      // Every subscriber is told, not just the first to see the map settle:
      // several components watch the same map through this hook.
      const settle = () => {
        settledMaps.add(map);
        onChange();
      };
      const listeners = [
        map.addListener('renderingtype_changed', onChange),
        map.addListener('tilesloaded', settle),
      ];
      const timer = setTimeout(settle, SETTLE_TIMEOUT_MS);
      return () => {
        clearTimeout(timer);
        listeners.forEach((listener) => listener.remove());
      };
    },
    [map],
  );

  return useSyncExternalStore(
    subscribe,
    () =>
      !!map &&
      settledMaps.has(map) &&
      typeof map.getRenderingType === 'function' &&
      map.getRenderingType() === 'VECTOR',
    () => false,
  );
}

/** A sliver of tilt left over from a gesture should not read as "3D on". */
const TILTED_THRESHOLD_DEG = 1;

/** True while the camera is tilted, whoever tilted it: our tween or the reader's fingers. */
export function useMapTilted(map: google.maps.Map | null): boolean {
  return useMapEventValue(
    map,
    'tilt_changed',
    (m) => typeof m.getTilt === 'function' && (m.getTilt() ?? 0) > TILTED_THRESHOLD_DEG,
  );
}
