import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { arcPath, haversineKm } from './geo';
import PlaybackDriver, { PLAYBACK_TILT, type MapDriver, type MapViewState } from './PlaybackDriver';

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

let cam: Camera;
let renderingType: 'VECTOR' | 'RASTER';
const listeners = new Map<string, Set<() => void>>();
const fire = (name: string) => listeners.get(name)?.forEach((fn) => fn());

const moveCamera = vi.fn((o: google.maps.CameraOptions) => {
  const center = o.center as { lat: number; lng: number } | undefined;
  if (center) {
    cam.lat = center.lat;
    cam.lng = center.lng;
  }
  if (o.zoom != null) cam.zoom = o.zoom;
  if (o.heading != null) cam.heading = o.heading;
  if (o.tilt != null && o.tilt !== cam.tilt) {
    cam.tilt = o.tilt;
    fire('tilt_changed');
  }
});

const fakeMap = {
  getCenter: () => ({ lat: () => cam.lat, lng: () => cam.lng }),
  getZoom: () => cam.zoom,
  getTilt: () => cam.tilt,
  getHeading: () => cam.heading,
  getRenderingType: () => renderingType,
  getDiv: () => ({ clientWidth: 800, clientHeight: 600 }),
  moveCamera,
  addListener: (name: string, fn: () => void) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name)!.add(fn);
    return { remove: () => listeners.get(name)?.delete(fn) };
  },
};

vi.mock('@vis.gl/react-google-maps', () => ({
  useMap: () => fakeMap,
  useMapsLibrary: (): null => null,
}));

/** The two Maps classes the traveler touches, recording what it does to them. */
class FakePolyline {
  static instances: FakePolyline[] = [];
  paths: { lat: number; lng: number }[][] = [];
  map: unknown = null;
  constructor(public options: Record<string, unknown>) {
    FakePolyline.instances.push(this);
  }
  setPath(path: { lat: number; lng: number }[]) {
    this.paths.push(path);
  }
  getMap() {
    return this.map;
  }
  setMap(map: unknown) {
    this.map = map;
  }
}

class FakeMarker {
  static instances: FakeMarker[] = [];
  positions: { lat: number; lng: number; altitude?: number }[] = [];
  map: unknown = null;
  content: HTMLElement;
  constructor(options: { content: HTMLElement }) {
    this.content = options.content;
    FakeMarker.instances.push(this);
  }
  set position(p: { lat: number; lng: number; altitude?: number }) {
    this.positions.push(p);
  }
}

function mount(reducedMotion = false) {
  let driver: MapDriver | null = null;
  const views: MapViewState[] = [];
  const onUserInterrupt = vi.fn();

  const utils = render(
    <PlaybackDriver
      register={(d) => {
        driver = d;
      }}
      onViewState={(v) => views.push(v)}
      onUserInterrupt={onUserInterrupt}
      reducedMotion={reducedMotion}
    />,
  );

  // A map's rendering type is only believed once its first tiles are in.
  act(() => fire('tilesloaded'));

  return { ...utils, driver: () => driver!, views, onUserInterrupt };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const airLeg = () => ({
  path: arcPath(JFK, PARIS),
  distanceKm: haversineKm(JFK, PARIS),
  mode: 'air' as const,
});
const groundLeg = () => ({
  path: arcPath(PARIS, LOUVRE),
  distanceKm: haversineKm(PARIS, LOUVRE),
  mode: 'ground' as const,
});

const sent = () => moveCamera.mock.calls.map(([o]) => o);

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout'],
  });
  cam = { lat: PARIS.lat, lng: PARIS.lng, zoom: 14, tilt: 0, heading: 0 };
  renderingType = 'VECTOR';
  listeners.clear();
  moveCamera.mockClear();
  FakePolyline.instances = [];
  FakeMarker.instances = [];
  vi.stubGlobal('google', {
    maps: { Polyline: FakePolyline, marker: { AdvancedMarkerElement: FakeMarker } },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PlaybackDriver', () => {
  it('reports whether the live map is vector and whether it is tilted', async () => {
    const { views, driver } = mount(true);
    expect(views[views.length - 1]).toEqual({ is3D: true, tilted: false });

    act(() => driver().toggleTilt());
    expect(views[views.length - 1]).toEqual({ is3D: true, tilted: true });
  });

  it('follows the map down to raster when vector rendering is lost', () => {
    const { views } = mount();
    act(() => {
      renderingType = 'RASTER';
      fire('renderingtype_changed');
    });
    expect(views[views.length - 1].is3D).toBe(false);
  });

  describe('on a vector map', () => {
    it('tilts into the leg and lifts the traveler off the ground on a flight', async () => {
      cam = { ...cam, lat: JFK.lat, lng: JFK.lng };
      const { driver } = mount();
      const leg = airLeg();

      const done = driver().travel(leg, 1);
      await advance(1500);

      // Mid-flight: airborne, and the ink ends on the dot.
      const marker = FakeMarker.instances[0];
      const here = marker.positions[marker.positions.length - 1];
      expect(here.altitude).toBeGreaterThan(15_000);
      expect(marker.map).toBe(fakeMap);
      const ink = FakePolyline.instances[0];
      const inked = ink.paths[ink.paths.length - 1];
      expect(inked[inked.length - 1].lat).toBeCloseTo(here.lat, 9);
      expect(ink.map).toBe(fakeMap);

      await advance(4000);
      await expect(done).resolves.toBe(true);

      expect(cam.tilt).toBeCloseTo(PLAYBACK_TILT, 9);
      expect(cam.lat).toBeCloseTo(PARIS.lat, 6);
      // Landed: the dot is gone, the leg stays inked.
      expect(marker.map).toBeNull();
      expect(ink.map).toBe(fakeMap);
      expect(marker.content.className).toBe('wl-traveler');
    });

    it('swings toward the leg’s bearing without ever spinning more than the cap', async () => {
      // Heading 0, leg due south-west-ish: the full turn would exceed the cap.
      cam = { ...cam, lat: PARIS.lat, lng: PARIS.lng, heading: 0 };
      const { driver } = mount();
      const south = { lat: PARIS.lat - 0.02, lng: PARIS.lng };

      void driver().travel({ path: arcPath(PARIS, south), distanceKm: 2.2, mode: 'ground' }, 1);
      await advance(1500);

      expect(cam.heading).toBeCloseTo(70, 6);
    });

    it('keeps a ground leg on the ground', async () => {
      const { driver } = mount();

      void driver().travel(groundLeg(), 1);
      await advance(1500);

      FakeMarker.instances[0].positions.forEach((p) => expect(p).not.toHaveProperty('altitude'));
    });

    it('hands the camera back level when the tour ends', async () => {
      const { driver } = mount();

      void driver().travel(groundLeg(), 1);
      await advance(1500);
      expect(cam.tilt).toBeCloseTo(PLAYBACK_TILT, 9);

      act(() => driver().rest());
      await advance(1000);

      expect(cam.tilt).toBeCloseTo(0, 9);
      expect(cam.heading).toBeCloseTo(0, 9);
      expect(FakePolyline.instances[0].map).toBeNull();
    });

    it('returns to 3D after a tour that started in 3D', async () => {
      const { driver } = mount();
      act(() => driver().toggleTilt());
      await advance(1000);
      expect(cam.tilt).toBeCloseTo(PLAYBACK_TILT, 9);

      void driver().travel(groundLeg(), 1);
      await advance(1500);
      act(() => driver().rest());
      await advance(1000);

      expect(cam.tilt).toBeCloseTo(PLAYBACK_TILT, 9);
      expect(cam.heading).toBeCloseTo(0, 9);
    });

    it('finishes the tour flat once the reader switches 3D off mid-tour', async () => {
      const { driver } = mount();

      void driver().goTo(PARIS);
      await advance(1500);
      expect(cam.tilt).toBeCloseTo(PLAYBACK_TILT, 9);

      act(() => driver().toggleTilt());
      await advance(1000);
      expect(cam.tilt).toBeCloseTo(0, 9);

      moveCamera.mockClear();
      void driver().travel(groundLeg(), 1);
      await advance(1500);

      sent().forEach((o) => expect(o).not.toHaveProperty('tilt'));
      expect(cam.tilt).toBeCloseTo(0, 9);
    });

    it('levels instantly on a day change so the refit frames a flat map', async () => {
      const { driver } = mount();
      void driver().goTo(PARIS);
      await advance(1500);

      moveCamera.mockClear();
      act(() => driver().rest(true));

      expect(moveCamera).toHaveBeenCalledTimes(1);
      expect(moveCamera).toHaveBeenCalledWith({ tilt: 0, heading: 0 });
    });

    it('freezes mid-leg on halt and leaves the traveler where it stopped', async () => {
      cam = { ...cam, lat: JFK.lat, lng: JFK.lng };
      const { driver } = mount();

      const done = driver().travel(airLeg(), 1);
      await advance(800);
      act(() => driver().halt());
      const frames = moveCamera.mock.calls.length;
      await advance(4000);

      await expect(done).resolves.toBe(false);
      expect(moveCamera.mock.calls.length).toBe(frames);
      expect(FakeMarker.instances[0].map).toBe(fakeMap);
    });
  });

  describe('on a raster map', () => {
    beforeEach(() => {
      renderingType = 'RASTER';
    });

    it('never sends tilt or heading and never lifts the traveler', async () => {
      cam = { ...cam, lat: JFK.lat, lng: JFK.lng };
      const { driver } = mount();

      void driver().goTo(JFK);
      await advance(1500);
      const done = driver().travel(airLeg(), 1);
      await advance(5000);
      await expect(done).resolves.toBe(true);
      act(() => driver().rest());
      await advance(1000);

      sent().forEach((o) => {
        expect(o).not.toHaveProperty('tilt');
        expect(o).not.toHaveProperty('heading');
      });
      FakeMarker.instances[0].positions.forEach((p) => expect(p).not.toHaveProperty('altitude'));
    });

    it('ignores the 3D toggle', () => {
      const { driver } = mount();
      act(() => driver().toggleTilt());
      expect(moveCamera).not.toHaveBeenCalled();
    });
  });

  it('is a silent no-op traveler when the Maps script is absent', async () => {
    vi.unstubAllGlobals();
    const { driver } = mount();

    const done = driver().travel(groundLeg(), 1);
    await advance(1500);

    await expect(done).resolves.toBe(true);
    expect(FakePolyline.instances).toHaveLength(0);
  });

  it('keeps the tour running if the Maps API rejects the traveler', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('google', {
      maps: {
        Polyline: class {
          constructor() {
            throw new Error('boom');
          }
        },
      },
    });
    const { driver } = mount();

    const done = driver().travel(groundLeg(), 1);
    await advance(1500);

    await expect(done).resolves.toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('cuts to the stop and inks the whole leg under reduced motion', async () => {
    const { driver } = mount(true);
    const leg = groundLeg();

    await expect(driver().travel(leg, 1)).resolves.toBe(true);

    const ink = FakePolyline.instances[0];
    expect(ink.paths).toHaveLength(1);
    expect(ink.paths[0]).toHaveLength(leg.path.length);
    expect(cam.lat).toBeCloseTo(LOUVRE.lat, 9);
  });
});
