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
 * True only while the live map is really rendering as a vector map.
 *
 * Asking for `renderingType="VECTOR"` is a request, not a guarantee: a browser
 * without WebGL falls back to raster, where tilt, heading and marker altitude
 * are silently ignored. Everything 3D keys off this, so a fallback map behaves
 * exactly like the flat one it replaced. A map without the method (older API,
 * test stub) reads as raster.
 */
export function useMapIs3D(map: google.maps.Map | null): boolean {
  return useMapEventValue(
    map,
    'renderingtype_changed',
    (m) => typeof m.getRenderingType === 'function' && m.getRenderingType() === 'VECTOR',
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
