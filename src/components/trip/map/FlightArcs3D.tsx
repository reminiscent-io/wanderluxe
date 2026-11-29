import React, { useEffect, useMemo, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import type { FlightArcOverlay, FlightArcSpec } from './FlightArcOverlay';
import { segmentStroke, type DayEmphasis } from './mapTheme';
import { buildSegmentArcs, type RouteSegment } from './routeSegments';
import { useMapIs3D } from './useMapIs3D';

export interface FlightArcs3DProps {
  segments: RouteSegment[];
  dates: string[];
  focusedDate?: string | null;
}

/** A touch heavier than the ground line, so the lifted arc leads and its dashed twin reads as the shadow. */
const ARC_WIDTH_PX = 3.5;

/**
 * Flight legs as arcs that rise off the map when it is tilted.
 *
 * Renders nothing itself: it owns a WebGL overlay on the live map. Three and
 * the overlay load only once the map is really a vector map and the trip
 * really has a flight, so a raster fallback or a road trip never pays for them.
 */
const FlightArcs3D: React.FC<FlightArcs3DProps> = ({ segments, dates, focusedDate = null }) => {
  const map = useMap();
  const is3D = useMapIs3D(map);
  const overlayRef = useRef<FlightArcOverlay | null>(null);

  const specs = useMemo<FlightArcSpec[]>(() => {
    const air = segments.filter((s) => s.mode === 'air');
    if (air.length === 0) return [];
    // Built from every segment, not just the flights: a repeat pass bows wider,
    // and the lifted arc has to stand over the same line the route layer drew.
    const arcs = buildSegmentArcs(segments);
    const dayCount = Math.max(1, dates.length);

    return air.flatMap((segment) => {
      const path = arcs.get(segment.id);
      if (!path) return [];
      const emphasis: DayEmphasis = focusedDate
        ? segment.date === focusedDate
          ? 'focused'
          : 'dimmed'
        : 'normal';
      const stroke = segmentStroke(
        Math.max(0, dates.indexOf(segment.date)),
        dayCount,
        emphasis,
        segment.inferred,
      );
      return [
        {
          id: segment.id,
          path,
          distanceKm: segment.distanceKm,
          color: stroke.color,
          opacity: stroke.opacity,
          width: ARC_WIDTH_PX,
        },
      ];
    });
  }, [segments, dates, focusedDate]);

  const specsRef = useRef(specs);
  specsRef.current = specs;
  const wanted = !!map && is3D && specs.length > 0;

  useEffect(() => {
    if (!wanted || !map) return;
    let cancelled = false;
    let overlay: FlightArcOverlay | null = null;

    import('./FlightArcOverlay')
      .then(({ FlightArcOverlay: Overlay }) => {
        if (cancelled) return;
        overlay = new Overlay(map);
        overlay.setArcs(specsRef.current);
        overlayRef.current = overlay;
      })
      .catch((error) => {
        // The flat route is complete without this layer.
        console.warn('3D flight arcs unavailable:', error);
      });

    return () => {
      cancelled = true;
      overlay?.dispose();
      overlayRef.current = null;
    };
  }, [wanted, map]);

  useEffect(() => {
    overlayRef.current?.setArcs(specs);
  }, [specs]);

  return null;
};

export default FlightArcs3D;
