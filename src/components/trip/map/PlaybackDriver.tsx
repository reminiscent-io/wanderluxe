import React, { useEffect, useMemo, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import { bearing, slicePath, turnToward } from './cameraPath';
import { arcLiftMeters } from './geo';
import type { SegmentMode } from './routeSegments';
import type { LatLng } from './stopModel';
import { useCameraTween, type CameraAttitude } from './useCameraTween';
import { useMapIs3D, useMapTilted } from './useMapIs3D';
import { CAMERA_MS } from './usePlayback';
import { useTraveler } from './useTraveler';

/** Enough tilt to give the route depth, shallow enough that labels stay readable. */
export const PLAYBACK_TILT = 50;
/** How far the map may swing toward a leg's bearing in one step. */
const PLAYBACK_MAX_TURN = 70;
/** A stop is read at street level; never arrive zoomed further out than this. */
const STOP_ZOOM = 14;
const REST_MS = 600;

export interface TravelLeg {
  /** The exact line drawn on the map for this leg. */
  path: LatLng[];
  distanceKm: number;
  mode: SegmentMode;
}

/** Everything the view may ask of the camera. Registered from inside the Map subtree. */
export interface MapDriver {
  /** Plain eased move to a stop — the first stop, a step backwards, a leg with no line. */
  goTo(center: LatLng): Promise<boolean>;
  /** Follow a leg: the camera rides the path, the traveler rides it, the leg inks in. */
  travel(leg: TravelLeg, speed: number): Promise<boolean>;
  /** Freeze where we are (pause). The traveler stays put so Play resumes the same leg. */
  halt(): void;
  /** The tour is over: clear the traveler and hand the camera back as the tour found it. */
  rest(instant?: boolean): void;
  /** The 3D button. */
  toggleTilt(): void;
}

export interface MapViewState {
  /** The live map is a vector map, so tilt and heading actually do something. */
  is3D: boolean;
  tilted: boolean;
}

export interface PlaybackDriverProps {
  register: (driver: MapDriver | null) => void;
  onViewState: (state: MapViewState) => void;
  onUserInterrupt: () => void;
  reducedMotion: boolean;
}

/** Drives the camera from inside the Map subtree, where `useMap` resolves. */
const PlaybackDriver: React.FC<PlaybackDriverProps> = ({
  register,
  onViewState,
  onUserInterrupt,
  reducedMotion,
}) => {
  const map = useMap();
  const is3D = useMapIs3D(map);
  const tilted = useMapTilted(map);
  const { tweenTo, tiltTo, flyAlong, cancel } = useCameraTween({ map, reducedMotion, onUserInterrupt });
  const traveler = useTraveler(map);

  // Read through a ref so the registered driver keeps one identity while the
  // map flips between vector and raster underneath it.
  const is3DRef = useRef(is3D);
  useEffect(() => {
    is3DRef.current = is3D;
  }, [is3D]);

  /** The tilt the tour found, captured the first time it tilts the camera. */
  const restRef = useRef<{ tilt: number } | null>(null);
  /** The reader switched 3D off mid-tour: finish the tour flat rather than re-tilting every leg. */
  const flatTourRef = useRef(false);

  useEffect(() => {
    onViewState({ is3D, tilted });
  }, [is3D, tilted, onViewState]);

  const driver = useMemo<MapDriver | null>(() => {
    if (!map) return null;

    const stopZoom = () => Math.max(map.getZoom() ?? STOP_ZOOM, STOP_ZOOM);

    /** Tilt (and optionally turn) for the tour; empty on raster, where both are ignored. */
    const tourAttitude = (towards?: number): CameraAttitude => {
      if (!is3DRef.current || flatTourRef.current) return {};
      restRef.current ??= { tilt: map.getTilt?.() ?? 0 };
      return {
        tilt: PLAYBACK_TILT,
        ...(towards == null
          ? {}
          : { heading: turnToward(map.getHeading?.() ?? 0, towards, PLAYBACK_MAX_TURN) }),
      };
    };

    return {
      goTo(center) {
        traveler.clear();
        return tweenTo({ center, zoom: stopZoom(), ...tourAttitude() }, CAMERA_MS);
      },

      async travel(leg, speed) {
        const { path } = leg;
        if (path.length < 2) return false;

        // Altitude only means something on a vector map; on raster the marker
        // would be rejected or drawn in the wrong place.
        const lifted = leg.mode === 'air' && is3DRef.current;

        const arrived = await flyAlong(path, {
          zoom: stopZoom(),
          speed,
          ...tourAttitude(bearing(path[0], path[path.length - 1])),
          // The camera follows the traveler up, or the dot leaves the frame
          // on take-off and landing, where the view is close and the climb steep.
          ...(lifted ? { altitudeAt: (e: number) => arcLiftMeters(leg.distanceKm, e) } : {}),
          onProgress: (e, pos) =>
            traveler.update(pos, slicePath(path, e), lifted ? arcLiftMeters(leg.distanceKm, e) : 0),
        });
        if (arrived) traveler.arrive();
        return arrived;
      },

      halt() {
        cancel();
      },

      rest(instant = false) {
        cancel();
        traveler.clear();
        const rest = restRef.current;
        restRef.current = null;
        flatTourRef.current = false;
        if (!rest || !is3DRef.current) return;
        void tiltTo({ tilt: rest.tilt, heading: 0 }, instant ? 0 : REST_MS);
      },

      toggleTilt() {
        if (!is3DRef.current) return;
        const on = (map.getTilt?.() ?? 0) > 1;
        // Mid-tour, the button is an explicit choice that outlives the tour.
        if (restRef.current) {
          restRef.current.tilt = on ? 0 : PLAYBACK_TILT;
          flatTourRef.current = on;
        }
        void tiltTo(on ? { tilt: 0, heading: 0 } : { tilt: PLAYBACK_TILT }, REST_MS);
      },
    };
  }, [map, tweenTo, tiltTo, flyAlong, cancel, traveler]);

  useEffect(() => {
    register(driver);
    return () => register(null);
  }, [register, driver]);

  return null;
};

export default PlaybackDriver;
