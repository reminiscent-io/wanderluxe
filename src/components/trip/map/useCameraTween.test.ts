import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { arcPath } from './geo';
import { useCameraTween } from './useCameraTween';

const PARIS = { lat: 48.8566, lng: 2.3522 };
const LOUVRE = { lat: 48.8606, lng: 2.3376 };
const JFK = { lat: 40.6413, lng: -73.7781 };

interface Camera {
  lat: number;
  lng: number;
  zoom: number;
  tilt: number;
  heading: number;
}

/** A map that only remembers its camera, so tests can read back what we drove. */
function fakeMap(initial: Partial<Camera> = {}) {
  const cam: Camera = { lat: PARIS.lat, lng: PARIS.lng, zoom: 14, tilt: 0, heading: 0, ...initial };
  const listeners = new Map<string, () => void>();

  const moveCamera = vi.fn((o: google.maps.CameraOptions) => {
    const center = o.center as { lat: number; lng: number } | undefined;
    if (center) {
      cam.lat = center.lat;
      cam.lng = center.lng;
    }
    if (o.zoom != null) cam.zoom = o.zoom;
    if (o.tilt != null) cam.tilt = o.tilt;
    if (o.heading != null) cam.heading = o.heading;
  });

  const map = {
    getCenter: () => ({ lat: () => cam.lat, lng: () => cam.lng }),
    getZoom: () => cam.zoom,
    getTilt: () => cam.tilt,
    getHeading: () => cam.heading,
    getDiv: () => ({ clientWidth: 800, clientHeight: 600 }),
    moveCamera,
    addListener: (name: string, fn: () => void) => {
      listeners.set(name, fn);
      return { remove: () => listeners.delete(name) };
    },
  } as unknown as google.maps.Map;

  return { map, cam, moveCamera, fire: (name: string) => listeners.get(name)?.() };
}

const calls = (moveCamera: ReturnType<typeof fakeMap>['moveCamera']) =>
  moveCamera.mock.calls.map(([o]) => o);

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout'],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useCameraTween', () => {
  describe('tweenTo', () => {
    it('never sends tilt or heading unless asked, so a raster map sees none', async () => {
      const { map, moveCamera } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));

      const done = result.current.tweenTo({ center: LOUVRE, zoom: 15 }, 300);
      await advance(400);

      await expect(done).resolves.toBe(true);
      expect(calls(moveCamera).length).toBeGreaterThan(1);
      calls(moveCamera).forEach((o) => {
        expect(o).not.toHaveProperty('tilt');
        expect(o).not.toHaveProperty('heading');
      });
    });

    it('eases tilt and heading to the target alongside the centre', async () => {
      const { map, cam } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));

      void result.current.tweenTo({ center: LOUVRE, zoom: 15, tilt: 50, heading: 90 }, 300);
      await advance(400);

      expect(cam.lat).toBeCloseTo(LOUVRE.lat, 9);
      expect(cam.zoom).toBeCloseTo(15, 9);
      expect(cam.tilt).toBeCloseTo(50, 9);
      expect(cam.heading).toBeCloseTo(90, 9);
    });

    it('turns the heading the short way through north', async () => {
      const { map, moveCamera } = fakeMap({ heading: 350 });
      const { result } = renderHook(() => useCameraTween({ map }));

      void result.current.tweenTo({ center: LOUVRE, heading: 10 }, 300);
      await advance(400);

      // 350 → 370 (i.e. 10), never down through 180.
      calls(moveCamera).forEach((o) => {
        expect(o.heading).toBeGreaterThanOrEqual(350);
        expect(o.heading).toBeLessThanOrEqual(370);
      });
    });

    it('cuts straight to the target under reduced motion', async () => {
      const { map, moveCamera } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map, reducedMotion: true }));

      await expect(result.current.tweenTo({ center: LOUVRE, zoom: 15, tilt: 50 }, 300)).resolves.toBe(true);

      expect(moveCamera).toHaveBeenCalledTimes(1);
      expect(moveCamera).toHaveBeenCalledWith({ center: LOUVRE, zoom: 15, tilt: 50 });
    });
  });

  describe('tiltTo', () => {
    it('leaves centre and zoom alone, so it cannot fight a refit', async () => {
      const { map, moveCamera, cam } = fakeMap({ tilt: 50, heading: 40 });
      const { result } = renderHook(() => useCameraTween({ map }));

      void result.current.tiltTo({ tilt: 0, heading: 0 }, 300);
      await advance(400);

      calls(moveCamera).forEach((o) => {
        expect(o).not.toHaveProperty('center');
        expect(o).not.toHaveProperty('zoom');
      });
      expect(cam.tilt).toBeCloseTo(0, 9);
      expect(cam.heading).toBeCloseTo(0, 9);
    });

    it('does nothing when no attitude is requested', async () => {
      const { map, moveCamera } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));

      await expect(result.current.tiltTo({}, 300)).resolves.toBe(true);
      expect(moveCamera).not.toHaveBeenCalled();
    });
  });

  describe('flyAlong', () => {
    it('follows a short hop without pulling back', async () => {
      const { map, moveCamera, cam } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));
      const path = arcPath(PARIS, LOUVRE);

      const done = result.current.flyAlong(path, { zoom: 14 });
      await advance(1000);

      await expect(done).resolves.toBe(true);
      calls(moveCamera).forEach((o) => expect(o.zoom).toBeCloseTo(14, 9));
      expect(cam.lat).toBeCloseTo(LOUVRE.lat, 6);
      expect(cam.lng).toBeCloseTo(LOUVRE.lng, 6);
    });

    it('pulls back mid-leg on a long flight and comes back down', async () => {
      const { map, moveCamera, cam } = fakeMap({ lat: JFK.lat, lng: JFK.lng });
      const { result } = renderHook(() => useCameraTween({ map }));
      const path = arcPath(JFK, PARIS);

      const done = result.current.flyAlong(path, { zoom: 14 });
      await advance(4000);

      await expect(done).resolves.toBe(true);
      const zooms = calls(moveCamera).map((o) => o.zoom as number);
      expect(Math.min(...zooms)).toBeLessThan(6);
      expect(zooms[zooms.length - 1]).toBeCloseTo(14, 9);
      expect(cam.lat).toBeCloseTo(PARIS.lat, 6);
      expect(cam.lng).toBeCloseTo(PARIS.lng, 6);
    });

    it('reports eased progress from the start of the path to its end', async () => {
      const { map } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));
      const path = arcPath(PARIS, LOUVRE);
      const seen: { t: number; lat: number }[] = [];

      void result.current.flyAlong(path, { zoom: 14, onProgress: (t, pos) => seen.push({ t, lat: pos.lat }) });
      await advance(1000);

      expect(seen.length).toBeGreaterThan(2);
      expect(seen.map((s) => s.t)).toEqual([...seen.map((s) => s.t)].sort((a, b) => a - b));
      expect(seen[seen.length - 1].t).toBe(1);
      expect(seen[seen.length - 1].lat).toBeCloseTo(LOUVRE.lat, 9);
    });

    it('joins the path smoothly when the camera starts somewhere else', async () => {
      // The reader panned away while paused: the first frame must not teleport
      // to the start of the leg.
      const away = { lat: PARIS.lat + 0.02, lng: PARIS.lng + 0.02 };
      const { map, moveCamera } = fakeMap(away);
      const { result } = renderHook(() => useCameraTween({ map }));

      void result.current.flyAlong(arcPath(PARIS, LOUVRE), { zoom: 14 });
      await advance(20);

      const first = calls(moveCamera)[0].center as { lat: number; lng: number };
      expect(Math.abs(first.lat - away.lat)).toBeLessThan(0.005);
      expect(Math.abs(first.lng - away.lng)).toBeLessThan(0.005);
    });

    it('runs faster at a higher playback speed', async () => {
      const { map } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));
      const settled = vi.fn();

      void result.current.flyAlong(arcPath(PARIS, LOUVRE), { zoom: 14, speed: 2 }).then(settled);
      await advance(500);

      expect(settled).toHaveBeenCalledWith(true);
    });

    it('cuts to the end and still reports arrival under reduced motion', async () => {
      const { map, moveCamera } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map, reducedMotion: true }));
      const onProgress = vi.fn();
      const path = arcPath(PARIS, LOUVRE);

      await expect(result.current.flyAlong(path, { zoom: 15, tilt: 50, onProgress })).resolves.toBe(true);

      expect(moveCamera).toHaveBeenCalledTimes(1);
      expect(moveCamera).toHaveBeenCalledWith({ center: LOUVRE, zoom: 15, tilt: 50 });
      expect(onProgress).toHaveBeenCalledTimes(1);
      expect(onProgress).toHaveBeenCalledWith(1, LOUVRE);
    });

    it('resolves false for an empty path', async () => {
      const { map, moveCamera } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map }));

      await expect(result.current.flyAlong([])).resolves.toBe(false);
      expect(moveCamera).not.toHaveBeenCalled();
    });
  });

  describe('flyAlong with a lifted traveler', () => {
    it('aims past the ground point by the tilt the map actually grants', async () => {
      // A map that grants less tilt than it is asked for, as the live one does
      // when zoomed out.
      const { map, cam, moveCamera } = fakeMap({ lat: JFK.lat, lng: JFK.lng, heading: 0 });
      const grant = moveCamera.getMockImplementation()!;
      moveCamera.mockImplementation((o: google.maps.CameraOptions) => {
        grant(o);
        cam.tilt = Math.min(cam.tilt, 30);
      });
      const { result } = renderHook(() => useCameraTween({ map }));

      const path = arcPath(JFK, PARIS);
      const seen: { ground: { lat: number; lng: number }; aimed: { lat: number; lng: number } }[] = [];
      const done = result.current.flyAlong(path, {
        zoom: 14,
        tilt: 50,
        durationMs: 400,
        altitudeAt: () => 100_000,
        onProgress: (_e, pos) => seen.push({ ground: pos, aimed: { lat: cam.lat, lng: cam.lng } }),
      });
      await advance(500);
      await expect(done).resolves.toBe(true);

      // Heading is 0, so the aim sits due north of the traveler's ground point,
      // by altitude × tan(30°): the granted tilt, not the 50° that was asked.
      const last = seen[seen.length - 1];
      const northKm = (last.aimed.lat - last.ground.lat) * 111.19;
      expect(northKm).toBeCloseTo(100 * Math.tan(Math.PI / 6), 0);
      expect(last.aimed.lng).toBeCloseTo(last.ground.lng, 3);

      // Attitude first, then centre: the tilt has to be read back in between.
      const moves = calls(moveCamera);
      expect(moves[moves.length - 2]).toHaveProperty('tilt');
      expect(moves[moves.length - 2]).not.toHaveProperty('center');
      expect(moves[moves.length - 1]).toHaveProperty('center');
    });

    it('aims straight at the ground point when nothing is in the air', async () => {
      const { map, cam } = fakeMap({ lat: JFK.lat, lng: JFK.lng });
      const { result } = renderHook(() => useCameraTween({ map }));

      const done = result.current.flyAlong(arcPath(JFK, PARIS), { zoom: 14, tilt: 45, durationMs: 400 });
      await advance(500);
      await expect(done).resolves.toBe(true);
      expect(cam.lat).toBeCloseTo(PARIS.lat, 5);
      expect(cam.lng).toBeCloseTo(PARIS.lng, 5);
    });
  });

  describe('interruption', () => {
    it('resolves false when another move takes the camera first', async () => {
      const { map } = fakeMap({ lat: JFK.lat, lng: JFK.lng });
      const { result } = renderHook(() => useCameraTween({ map }));

      const flight = result.current.flyAlong(arcPath(JFK, PARIS), { zoom: 14 });
      await advance(200);
      const hop = result.current.tweenTo({ center: LOUVRE }, 100);
      await advance(200);

      await expect(flight).resolves.toBe(false);
      await expect(hop).resolves.toBe(true);
    });

    it('lets a drag stop a leg mid-flight and tells the caller', async () => {
      const onUserInterrupt = vi.fn();
      const { map, moveCamera, fire } = fakeMap({ lat: JFK.lat, lng: JFK.lng });
      const { result } = renderHook(() => useCameraTween({ map, onUserInterrupt }));

      const flight = result.current.flyAlong(arcPath(JFK, PARIS), { zoom: 14 });
      await advance(200);
      expect(result.current.isTweening()).toBe(true);

      fire('dragstart');
      const framesAtDrag = moveCamera.mock.calls.length;
      await advance(2000);

      await expect(flight).resolves.toBe(false);
      expect(onUserInterrupt).toHaveBeenCalledTimes(1);
      expect(result.current.isTweening()).toBe(false);
      expect(moveCamera.mock.calls.length).toBe(framesAtDrag);
    });

    it('does not mistake a click during our own move for the user taking over', async () => {
      const onUserInterrupt = vi.fn();
      const { map, fire } = fakeMap();
      const { result } = renderHook(() => useCameraTween({ map, onUserInterrupt }));

      void result.current.tweenTo({ center: LOUVRE }, 300);
      await advance(100);
      fire('click');
      expect(onUserInterrupt).not.toHaveBeenCalled();

      await advance(400);
      fire('click');
      expect(onUserInterrupt).toHaveBeenCalledTimes(1);
    });

    it('stops driving the camera once unmounted', async () => {
      const { map, moveCamera } = fakeMap({ lat: JFK.lat, lng: JFK.lng });
      const { result, unmount } = renderHook(() => useCameraTween({ map }));

      void result.current.flyAlong(arcPath(JFK, PARIS), { zoom: 14 });
      await advance(200);
      unmount();
      const frames = moveCamera.mock.calls.length;
      await advance(2000);

      expect(moveCamera.mock.calls.length).toBe(frames);
    });
  });
});
