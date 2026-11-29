import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { defaultUnits, formatDistance } from '../map/geo';
import { usePrefersReducedMotion } from '../map/usePlayback';
import AtlasGlobe, { type AtlasGlobeHandle } from './AtlasGlobe';
import { tripLeadIn } from './atlasFormat';
import { atlasSummary, type AtlasModel, type AtlasPin } from './atlasModel';
import { ATLAS_COLORS } from './atlasTheme';

export interface TravelAtlasViewProps {
  model: AtlasModel;
  /** The viewer's local date, YYYY-MM-DD. */
  today: string;
  /** Destinations are still being located. */
  loading?: boolean;
  /** No home base saved on the profile, so there is nowhere to draw routes from. */
  homeMissing?: boolean;
  onOpenTrip: (tripId: string) => void;
  className?: string;
}

interface Shortcut {
  key: string;
  lead: string;
  pin: AtlasPin;
}

/** The three places worth a one-tap turn of the globe: now, next, latest. */
function shortcuts(model: AtlasModel, today: string): Shortcut[] {
  const pick = (status: AtlasPin['status']) => model.pins.find((p) => p.status === status);
  const out: Shortcut[] = [];

  const current = pick('current');
  if (current) out.push({ key: 'now', lead: 'Now', pin: current });

  const upcoming = model.pins
    .filter((p) => p.status === 'upcoming')
    .sort((a, b) => (a.trips[0].arrivalDate ?? '').localeCompare(b.trips[0].arrivalDate ?? ''))[0];
  if (upcoming) {
    out.push({ key: 'next', lead: tripLeadIn(upcoming.trips[0], today) ?? 'Next', pin: upcoming });
  }

  const latest = model.pins
    .filter((p) => p.status === 'past')
    .sort((a, b) => (b.trips[0].arrivalDate ?? '').localeCompare(a.trips[0].arrivalDate ?? ''))[0];
  if (latest) out.push({ key: 'latest', lead: 'Latest', pin: latest });

  return out;
}

const LegendMark: React.FC<{ kind: 'been' | 'planned' | 'home' }> = ({ kind }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
    {kind === 'been' && <circle cx="6" cy="6" r="4.5" fill={ATLAS_COLORS.bronze} />}
    {kind === 'planned' && (
      <circle cx="6" cy="6" r="3.6" fill="none" stroke={ATLAS_COLORS.bronze} strokeWidth="1.8" />
    )}
    {kind === 'home' && (
      <>
        <circle cx="6" cy="6" r="4.6" fill="none" stroke={ATLAS_COLORS.bronze} strokeWidth="1.2" />
        <circle cx="6" cy="6" r="1.8" fill={ATLAS_COLORS.bronze} />
      </>
    )}
  </svg>
);

/**
 * The atlas section: globe on one side, the few numbers it proves on the
 * other. Presentational: it takes a built model, so it renders the same in the
 * app, in tests and in a harness with no network.
 */
const TravelAtlasView: React.FC<TravelAtlasViewProps> = ({
  model,
  today,
  loading = false,
  homeMissing = false,
  onOpenTrip,
  className,
}) => {
  const reducedMotion = usePrefersReducedMotion();
  const globeRef = useRef<AtlasGlobeHandle>(null);
  const [supported, setSupported] = useState(true);
  const [activePinId, setActivePinId] = useState<string | null>(model.focusPinId);

  // Follow the model's focus until someone picks a place themselves.
  const pickedRef = useRef(false);
  useEffect(() => {
    if (!pickedRef.current) setActivePinId(model.focusPinId);
  }, [model.focusPinId]);

  const units = useMemo(() => defaultUnits(), []);
  const jumps = useMemo(() => shortcuts(model, today), [model, today]);

  if (!supported) return null;

  const { stats } = model;
  const empty = model.pins.length === 0;

  const jumpTo = (pinId: string) => {
    pickedRef.current = true;
    setActivePinId(pinId);
    globeRef.current?.flyTo(pinId);
  };

  return (
    <section className={cn('mb-10', className)} aria-labelledby="travel-atlas-heading">
      {/* Phone: heading, globe, numbers. Desktop: globe left, the rest beside it. */}
      <div className="grid gap-x-12 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] md:grid-rows-[1fr_auto_auto_1fr]">
        <h2
          id="travel-atlas-heading"
          className="font-display text-2xl text-foreground md:col-start-2 md:row-start-2 md:text-3xl"
        >
          Your atlas
        </h2>

        <AtlasGlobe
          ref={globeRef}
          model={model}
          today={today}
          reducedMotion={reducedMotion}
          activePinId={activePinId}
          onActivePinChange={(pinId) => {
            pickedRef.current = true;
            setActivePinId(pinId);
          }}
          onOpenTrip={onOpenTrip}
          onUnsupported={() => setSupported(false)}
          // The square leaves air round the sphere for arcs; on a phone that
          // air is pulled back so the globe does not push the numbers away.
          className="mx-auto -my-5 max-w-[21rem] md:col-start-1 md:row-span-4 md:row-start-1 md:my-0 md:max-w-none"
        />

        <div className="min-w-0 md:col-start-2 md:row-start-3">

          {empty ? (
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              {loading
                ? 'Finding your trips on the map…'
                : 'Trips appear here once they have a destination we can place.'}
            </p>
          ) : (
            <>
              <p className="mt-3 max-w-prose text-base text-muted-foreground">
                {atlasSummary(stats).map((part, index) =>
                  part.strong ? (
                    <span key={index} className="font-medium text-foreground">
                      {part.text}
                    </span>
                  ) : (
                    <React.Fragment key={index}>{part.text}</React.Fragment>
                  ),
                )}
                {stats.farthest && (
                  <>
                    {' '}
                    Farthest from home:{' '}
                    <span className="font-medium text-foreground">{stats.farthest.label}</span>,{' '}
                    {formatDistance(stats.farthest.km, units)}.
                  </>
                )}
              </p>

              {jumps.length > 0 && (
                <div className="mt-5 flex flex-wrap gap-2">
                  {jumps.map(({ key, lead, pin }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => jumpTo(pin.id)}
                      aria-pressed={activePinId === pin.id}
                      className={cn(
                        'inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-full border px-4 py-2 text-sm transition-colors sm:min-h-0 sm:px-3.5 sm:py-1.5',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                        activePinId === pin.id
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card text-foreground hover:bg-secondary',
                      )}
                    >
                      <span className={cn('shrink-0', activePinId !== pin.id && 'text-muted-foreground')}>
                        {lead}
                      </span>
                      <span className="truncate font-medium">{pin.label}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 text-ui-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <LegendMark kind="been" /> Been
                </span>
                <span className="flex items-center gap-1.5">
                  <LegendMark kind="planned" /> Planned
                </span>
                {model.home && (
                  <span className="flex items-center gap-1.5">
                    <LegendMark kind="home" /> Home
                  </span>
                )}
              </div>

              {homeMissing && (
                <p className="mt-4 text-ui-sm text-muted-foreground">
                  <Link
                    to="/profile"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Add your home base
                  </Link>{' '}
                  to draw the routes you have flown.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};

export default TravelAtlasView;
