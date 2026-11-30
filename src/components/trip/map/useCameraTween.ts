import { useCallback, useEffect, useRef } from 'react';
import {
  aimBelow,
  flightDip,
  flightDuration,
  flightZoom,
  pathLengthKm,
  pointAlong,
  shortestAngle,
} from './cameraPath';
import type { LatLng } from './stopModel';

/** Tilt and heading are optional everywhere: a raster map ignores both, so
    callers on one simply leave them undefined and nothing is sent. */
export interface CameraAttitude {
  tilt?: number;
  heading?: number;
}

export interface CameraTarget extends CameraAttitude {
  center: LatLng;
  zoom?: number;
}

export interface FlyAlongOptions extends CameraAttitude {
  zoom?: number;
  /** Playback speed multiplier; shortens the distance-derived duration. */
  speed?: number;
  /** Overrides the distance-derived duration. */
  durationMs?: number;
  /**
   * How high the traveler is at eased progress `e`, in metres. On a tilted map
   * the camera aims past the ground point so the traveler, not the ground under
   * it, stays in the centre of the view.
   */
  altitudeAt?: (e: number) => number;
  /** Eased progress and the path position it maps to, once per frame. */
  onProgress?: (t: number, pos: LatLng) => void;
}

/** Matches the design system's exponential ease-out: decisive, no bounce. */
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/**
 * A leg that pulls back and returns is a journey, not a snap: it needs to
 * gather speed as well as shed it, or the take-off reads as a jump cut.
 */
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

const FALLBACK_VIEWPORT_PX = 600;

function viewportPx(map: google.maps.Map): number {
  const div = typeof map.getDiv === 'function' ? map.getDiv() : null;
  const side = div ? Math.min(div.clientWidth, div.clientHeight) : 0;
  return side > 0 ? side : FALLBACK_VIEWPORT_PX;
}

function readAttitude(map: google.maps.Map): Required<CameraAttitude> {
  return {
    tilt: (typeof map.getTilt === 'function' ? map.getTilt() : 0) ?? 0,
    heading: (typeof map.getHeading === 'function' ? map.getHeading() : 0) ?? 0,
  };
}

/** Blend toward the requested attitude, emitting only the fields that were asked for. */
function attitudeBlend(from: Required<CameraAttitude>, to: CameraAttitude) {
  const turn = to.heading == null ? 0 : shortestAngle(from.heading, to.heading);
  return (e: number): CameraAttitude => ({
    ...(to.tilt == null ? {} : { tilt: from.tilt + (to.tilt - from.tilt) * e }),
    ...(to.heading == null ? {} : { heading: from.heading + turn * e }),
  });
}

const attitudeOf = ({ tilt, heading }: CameraAttitude): CameraAttitude => ({
  ...(tilt == null ? {} : { tilt }),
  ...(heading == null ? {} : { heading }),
});

export interface UseCameraTweenOptions {
  map: google.maps.Map | null;
  /** Skip interpolation and cut straight to the target. */
  reducedMotion?: boolean;
  /** Fires when the user grabs the camera mid-tween. */
  onUserInterrupt?: () => void;
}

/**
 * Smooth programmatic camera moves.
 *
 * `panTo` eases but is not configurable and `moveCamera` is instant, so real
 * control means interpolating per frame. The `isTweening` flag lets the caller
 * tell our own camera changes apart from the user's — without it, every frame we
 * drive would look like a gesture and instantly pause playback.
 *
 * Every move resolves `true` when it arrives and `false` when something else
 * took the camera first, so a caller can tell "we are there" from "we gave up".
 */
export function useCameraTween({ map, reducedMotion = false, onUserInterrupt }: UseCameraTweenOptions) {
  const frameRef = useRef<number | null>(null);
  const tweeningRef = useRef(false);
  const settleRef = useRef<((arrived: boolean) => void) | null>(null);

  const cancel = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    tweeningRef.current = false;
    const settle = settleRef.current;
    settleRef.current = null;
    settle?.(false);
  }, []);

  useEffect(() => cancel, [cancel]);

  // A drag or click that we did not initiate is the user taking over.
  useEffect(() => {
    if (!map || !onUserInterrupt) return;
    const onClick = () => {
      if (!tweeningRef.current) onUserInterrupt();
    };
    // Only a real gesture fires dragstart — moveCamera never does — so it is
    // safe to honour mid-tween. A leg can now run for seconds; without this the
    // camera would wrestle the reader's finger the whole way.
    const onDrag = () => {
      cancel();
      onUserInterrupt();
    };
    const listeners = [map.addListener('dragstart', onDrag), map.addListener('click', onClick)];
    return () => listeners.forEach((l) => l.remove());
  }, [map, onUserInterrupt, cancel]);

  /** Instant camera change that our own interrupt listeners must not mistake for a gesture. */
  const jump = useCallback(
    (options: google.maps.CameraOptions) => {
      if (!map) return;
      tweeningRef.current = true;
      map.moveCamera(options);
      tweeningRef.current = false;
    },
    [map],
  );

  const animate = useCallback(
    (durationMs: number, ease: (t: number) => number, apply: (e: number) => void) =>
      new Promise<boolean>((resolve) => {
        const started = performance.now();
        tweeningRef.current = true;
        settleRef.current = resolve;

        const frame = (now: number) => {
          const t = Math.min(1, (now - started) / durationMs);
          apply(ease(t));

          if (t < 1) {
            frameRef.current = requestAnimationFrame(frame);
          } else {
            frameRef.current = null;
            tweeningRef.current = false;
            settleRef.current = null;
            resolve(true);
          }
        };

        frameRef.current = requestAnimationFrame(frame);
      }),
    [],
  );

  const tweenTo = useCallback(
    (target: CameraTarget, durationMs: number): Promise<boolean> => {
      if (!map) return Promise.resolve(false);
      cancel();

      const startCenter = map.getCenter();
      const startZoom = map.getZoom();

      if (reducedMotion || !startCenter || startZoom == null || durationMs <= 0) {
        jump({
          center: target.center,
          zoom: target.zoom ?? startZoom ?? undefined,
          ...attitudeOf(target),
        });
        return Promise.resolve(true);
      }

      const from = { lat: startCenter.lat(), lng: startCenter.lng(), zoom: startZoom };
      const toZoom = target.zoom ?? startZoom;
      const attitudeAt = attitudeBlend(readAttitude(map), target);

      // Interpolate the short way around the globe.
      const dLng = shortestAngle(from.lng, target.center.lng);

      return animate(durationMs, easeOutCubic, (e) => {
        map.moveCamera({
          center: {
            lat: from.lat + (target.center.lat - from.lat) * e,
            lng: from.lng + dLng * e,
          },
          zoom: from.zoom + (toZoom - from.zoom) * e,
          ...attitudeAt(e),
        });
      });
    },
    [map, reducedMotion, cancel, jump, animate],
  );

  /**
   * Change tilt and heading only, leaving centre and zoom to whoever else is
   * steering them — a `fitBounds` on day change must not be fought for the centre.
   */
  const tiltTo = useCallback(
    (target: CameraAttitude, durationMs: number): Promise<boolean> => {
      if (!map) return Promise.resolve(false);
      cancel();
      if (target.tilt == null && target.heading == null) return Promise.resolve(true);

      if (reducedMotion || durationMs <= 0) {
        jump(attitudeOf(target));
        return Promise.resolve(true);
      }

      const attitudeAt = attitudeBlend(readAttitude(map), target);
      return animate(durationMs, easeOutCubic, (e) => map.moveCamera(attitudeAt(e)));
    },
    [map, reducedMotion, cancel, jump, animate],
  );

  /**
   * Carry the camera along a path instead of cutting across it.
   *
   * A leg longer than the viewport pulls back until it fits, crosses, and comes
   * back down — so a flight is seen whole rather than as a blur of tiles that
   * never finish loading. A leg that already fits is the same short pan as
   * before, only following the line the reader can see.
   */
  const flyAlong = useCallback(
    (path: LatLng[], options: FlyAlongOptions = {}): Promise<boolean> => {
      if (!map || path.length === 0) return Promise.resolve(false);
      cancel();

      const end = path[path.length - 1];
      const startCenter = map.getCenter();
      const startZoom = map.getZoom();
      const toZoom = options.zoom ?? startZoom ?? undefined;

      if (reducedMotion || path.length < 2 || !startCenter || startZoom == null || toZoom == null) {
        jump({ center: end, zoom: toZoom, ...attitudeOf(options) });
        options.onProgress?.(1, end);
        return Promise.resolve(true);
      }

      const dip = flightDip({
        startZoom,
        endZoom: toZoom,
        distanceKm: pathLengthKm(path),
        lat: pointAlong(path, 0.5).lat,
        viewportPx: viewportPx(map),
      });
      const durationMs = options.durationMs ?? flightDuration(dip, options.speed);
      if (durationMs <= 0) {
        jump({ center: end, zoom: toZoom, ...attitudeOf(options) });
        options.onProgress?.(1, end);
        return Promise.resolve(true);
      }

      const attitudeAt = attitudeBlend(readAttitude(map), options);

      // The camera is not always sitting on the leg's first point (the reader
      // may have panned while paused). Folding that offset away early joins the
      // path smoothly instead of teleporting to it on the first frame.
      const offLat = startCenter.lat() - path[0].lat;
      const offLng = shortestAngle(path[0].lng, startCenter.lng());

      return animate(durationMs, dip > 0 ? easeInOutCubic : easeOutCubic, (e) => {
        const pos = pointAlong(path, e);
        const carry = (1 - e) ** 3;

        const zoom = flightZoom(startZoom, toZoom, dip, e);
        const altitude = options.altitudeAt?.(e) ?? 0;
        const centerOn = (aim: LatLng) => ({
          lat: aim.lat + offLat * carry,
          lng: aim.lng + offLng * carry,
        });

        if (altitude > 0) {
          // Two moves, because the map clamps tilt by zoom (30° out wide,
          // 45° at zoom 14) and reports what it granted at once. Set the
          // attitude, read back the real tilt, then aim: aiming with the tilt
          // that was asked for leaves the traveler well off centre.
          map.moveCamera({ zoom, ...attitudeAt(e) });
          const granted = readAttitude(map);
          map.moveCamera({ center: centerOn(aimBelow(pos, altitude, granted.tilt, granted.heading)) });
        } else {
          map.moveCamera({ center: centerOn(pos), zoom, ...attitudeAt(e) });
        }
        options.onProgress?.(e, pos);
      });
    },
    [map, reducedMotion, cancel, jump, animate],
  );

  return { tweenTo, tiltTo, flyAlong, cancel, isTweening: () => tweeningRef.current };
}
