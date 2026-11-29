import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { AtlasModel, AtlasPin } from './atlasModel';
import { formatDateRange, tripLeadIn } from './atlasFormat';
import type { GlobeScene } from './GlobeScene';
import { countryAt, type WorldData } from './worldShapes';

export interface AtlasGlobeHandle {
  flyTo: (pinId: string) => void;
}

export interface AtlasGlobeProps {
  model: AtlasModel;
  today: string;
  reducedMotion: boolean;
  /** The pin whose label shows when nothing is hovered. */
  activePinId: string | null;
  onActivePinChange: (pinId: string | null) => void;
  onOpenTrip: (tripId: string) => void;
  /** Fired once when WebGL turns out to be unavailable, so the parent can drop the section. */
  onUnsupported?: () => void;
  className?: string;
}

/** Countries to ink in, split by whether a trip there has started yet. */
function shadedCountries(world: WorldData, pins: AtlasPin[]) {
  const visited = new Set<string>();
  const planned = new Set<string>();
  pins.forEach((pin) => {
    const name = countryAt(world, pin.lat, pin.lng);
    if (!name) return;
    if (pin.visited) visited.add(name);
    else planned.add(name);
  });
  visited.forEach((name) => planned.delete(name));
  return { visited, planned };
}

/** A retina desktop earns the sharper sheet; a phone would only pay for it. */
function textureWidth(): number {
  if (typeof window === 'undefined') return 2048;
  return window.devicePixelRatio > 1.25 && window.innerWidth >= 768 ? 4096 : 2048;
}

const AtlasGlobe = React.forwardRef<AtlasGlobeHandle, AtlasGlobeProps>(function AtlasGlobe(
  { model, today, reducedMotion, activePinId, onActivePinChange, onOpenTrip, onUnsupported, className },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<GlobeScene | null>(null);
  const [world, setWorld] = useState<WorldData | null>(null);
  const [ready, setReady] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  /** A finger has no hover, so a tap pins the label open with its links live. */
  const [touchPinned, setTouchPinned] = useState(false);

  // Latest callbacks and data without re-creating the scene.
  const latest = useRef({ model, onOpenTrip, onActivePinChange, onUnsupported });
  latest.current = { model, onOpenTrip, onActivePinChange, onUnsupported };

  useImperativeHandle(ref, () => ({ flyTo: (pinId) => sceneRef.current?.flyTo(pinId) }), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let cancelled = false;
    let scene: GlobeScene | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let viewObserver: IntersectionObserver | null = null;
    let inView = true;

    const sync = () => {
      if (!scene) return;
      if (inView && document.visibilityState === 'visible') scene.start();
      else scene.stop();
    };

    // three and the scene load here, never with the page: the globe is its
    // own chunk and My Trips renders without waiting for it.
    Promise.all([import('./GlobeScene'), import('./worldData').then((m) => m.loadWorld())])
      .then(([{ GlobeScene: Scene }, loadedWorld]) => {
        if (cancelled) return;

        try {
          scene = new Scene({
            canvas,
            reducedMotion,
            onHover: (pinId) => {
              setHoveredId(pinId);
              if (pinId) setTouchPinned(false);
            },
            onSelect: (pinId, pointerType) => {
              const pin = latest.current.model.pins.find((p) => p.id === pinId);
              if (!pin) return;
              if (pointerType === 'touch') {
                latest.current.onActivePinChange(pinId);
                setTouchPinned(true);
              } else {
                latest.current.onOpenTrip(pin.trips[0].tripId);
              }
            },
            onTrack: (point) => {
              const label = labelRef.current;
              if (!label) return;
              if (!point) {
                label.style.opacity = '0';
                label.style.pointerEvents = 'none';
                return;
              }
              label.style.opacity = '1';
              label.style.pointerEvents = '';
              label.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0)`;
            },
          });
        } catch {
          // No WebGL (blocked, or a software renderer refused): no globe.
          latest.current.onUnsupported?.();
          return;
        }

        sceneRef.current = scene;
        const measure = () => {
          const rect = wrap.getBoundingClientRect();
          scene?.resize(rect.width, rect.height, window.devicePixelRatio || 1);
        };
        measure();
        resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(wrap);

        viewObserver = new IntersectionObserver(
          ([entry]) => {
            inView = entry.isIntersecting;
            sync();
          },
          { rootMargin: '120px' },
        );
        viewObserver.observe(wrap);
        document.addEventListener('visibilitychange', sync);

        setWorld(loadedWorld);
        setReady(true);
        sync();
      })
      .catch((error) => {
        console.warn('Travel atlas failed to load', error);
        if (!cancelled) latest.current.onUnsupported?.();
      });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', sync);
      resizeObserver?.disconnect();
      viewObserver?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
    };
    // The scene is created once; later prop changes flow through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sceneRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion, ready]);

  // Repaint the sheet only when the set of shaded countries actually changes.
  const shadeKey = world
    ? (() => {
        const { visited, planned } = shadedCountries(world, model.pins);
        return `${[...visited].sort().join('|')}#${[...planned].sort().join('|')}`;
      })()
    : null;

  useEffect(() => {
    const scene = sceneRef.current;
    if (!ready || !scene || !world || shadeKey == null) return;
    let cancelled = false;
    import('./globeTexture').then(({ drawGlobeTexture }) => {
      if (cancelled) return;
      const sheet = document.createElement('canvas');
      drawGlobeTexture(sheet, world, {
        width: textureWidth(),
        ...shadedCountries(world, latest.current.model.pins),
      });
      scene.setTexture(sheet);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, world, shadeKey]);

  useEffect(() => {
    if (ready) sceneRef.current?.setModel(model);
  }, [ready, model]);

  const shownId = hoveredId ?? activePinId;
  useEffect(() => {
    if (ready) sceneRef.current?.track(shownId);
  }, [ready, shownId]);

  const shown = model.pins.find((p) => p.id === shownId) ?? null;
  const lead = shown?.trips[0] ?? null;
  const leadIn = lead ? tripLeadIn(lead, today) : null;
  const linksLive = touchPinned && !hoveredId;

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const step = 0.26;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    sceneRef.current?.rotateBy(move[0], move[1]);
  };

  const summary =
    model.pins.length === 0
      ? 'Globe of your trips'
      : `Globe of your trips: ${model.pins.map((p) => p.label).join(', ')}. Use the arrow keys to turn it.`;

  return (
    <div ref={wrapRef} className={cn('relative aspect-square w-full', className)}>
      {/* The contact shadow that sits the globe on the page: bronze, never grey. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[18%] bottom-[5%] h-[7%] rounded-[50%] opacity-70 blur-xl"
        style={{ background: 'rgba(139, 119, 93, 0.38)' }}
      />
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={summary}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className={cn(
          'absolute inset-0 h-full w-full cursor-grab touch-pan-y outline-none',
          'transition-opacity duration-700 ease-out motion-reduce:transition-none',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background',
          ready ? 'opacity-100' : 'opacity-0',
        )}
      />

      {/* Positioned by the scene every frame; see onTrack above. */}
      <div
        ref={labelRef}
        className="pointer-events-none absolute left-0 top-0 z-10 opacity-0 transition-opacity duration-150 motion-reduce:transition-none"
      >
        {shown && lead && (
          <div
            className={cn(
              'w-max max-w-[220px] -translate-x-1/2 -translate-y-[calc(100%+14px)] rounded-lg border border-border',
              'bg-background/95 px-3 py-2 text-left shadow-warm',
              linksLive && 'pointer-events-auto',
            )}
            data-testid="atlas-label"
          >
            <p className="font-display text-base leading-tight text-foreground">{shown.label}</p>
            <p className="mt-0.5 text-ui-xs text-muted-foreground">
              {leadIn && <span className="font-medium text-foreground">{leadIn} · </span>}
              {formatDateRange(lead.arrivalDate, lead.departureDate)}
            </p>
            {shown.trips.length > 1 && (
              <p className="text-ui-xs text-muted-foreground">
                {shown.trips.length} trips here
              </p>
            )}
            {linksLive && (
              <button
                type="button"
                onClick={() => onOpenTrip(lead.tripId)}
                className="mt-1.5 text-ui-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Open trip
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export default AtlasGlobe;
