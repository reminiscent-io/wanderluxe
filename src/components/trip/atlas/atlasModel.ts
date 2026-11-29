import { haversineKm } from '../map/geo';
import type { LatLng } from '../map/stopModel';

export type AtlasStatus = 'past' | 'current' | 'upcoming';

/** The trip fields the atlas reads. Dates are floating YYYY-MM-DD strings. */
export interface AtlasTripInput {
  tripId: string;
  title: string;
  arrivalDate: string | null;
  departureDate: string | null;
}

/** Where a trip resolved to, as returned by the coordinates proxy. */
export interface AtlasPlace extends LatLng {
  name: string | null;
  address: string | null;
}

export interface AtlasTrip extends AtlasTripInput {
  status: AtlasStatus;
}

export interface AtlasPin extends LatLng {
  /** The id of the pin's lead trip; stable while that trip exists. */
  id: string;
  /** Short place name for the tooltip and the "farthest" line. */
  label: string;
  /** current beats upcoming beats past: the pin shows what matters next. */
  status: AtlasStatus;
  /** True once any trip here has started. Drives the filled marker. */
  visited: boolean;
  country: string | null;
  /** Lead trip first: current, then soonest upcoming, then most recent past. */
  trips: AtlasTrip[];
}

export interface AtlasArc {
  id: string;
  from: LatLng;
  to: LatLng;
  status: AtlasStatus;
}

export interface AtlasStats {
  places: number;
  countries: number;
  visitedCountries: number;
  /** Null without a home, or when nothing is far enough to be worth saying. */
  farthest: { label: string; km: number } | null;
}

export interface AtlasModel {
  pins: AtlasPin[];
  arcs: AtlasArc[];
  home: LatLng | null;
  /** The pin the globe turns to face first. */
  focusPinId: string | null;
  stats: AtlasStats;
}

/** Trips closer than this share a pin: two Tokyo trips are one place. */
const MERGE_KM = 30;
/** An arc shorter than this is a smudge next to the home marker. */
const MIN_ARC_KM = 120;

const STATUS_RANK: Record<AtlasStatus, number> = { current: 0, upcoming: 1, past: 2 };

/**
 * Trip dates are floating wall-clock strings, so they are compared as strings
 * against the viewer's local date. Parsing them would shift a trip by a day in
 * any zone behind UTC.
 */
export function tripStatus(
  arrivalDate: string | null,
  departureDate: string | null,
  today: string,
): AtlasStatus {
  const start = (arrivalDate ?? '').slice(0, 10);
  const end = (departureDate ?? '').slice(0, 10) || start;
  if (start && start > today) return 'upcoming';
  if (end && end < today) return 'past';
  return 'current';
}

/** The viewer's local calendar date as YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * The country of a formatted address is its last comma-separated part. Postal
 * codes ride along in some countries ("Singapore 018956"), so digits go.
 */
export function countryFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const last = address.split(',').pop()?.replace(/[\d-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return last && last.length > 1 ? last : null;
}

/** "Shibuya City, Tokyo, Japan" reads as "Shibuya City" on a tooltip. */
function shortLabel(place: AtlasPlace, fallback: string): string {
  const name = place.name?.trim();
  if (name) return name;
  const first = place.address?.split(',')[0]?.trim();
  return first || fallback;
}

function compareTrips(a: AtlasTrip, b: AtlasTrip): number {
  const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (rank !== 0) return rank;
  const aDate = a.arrivalDate ?? '';
  const bDate = b.arrivalDate ?? '';
  // Upcoming: soonest first. Past: most recent first.
  return a.status === 'upcoming' ? aDate.localeCompare(bDate) : bDate.localeCompare(aDate);
}

export interface BuildAtlasInput {
  trips: AtlasTripInput[];
  /** tripId → resolved place. Trips missing here simply have no pin. */
  places: Map<string, AtlasPlace | null | undefined>;
  home: AtlasPlace | null;
  today: string;
}

/**
 * Turn trips and their resolved places into what the globe draws: one pin per
 * place, one arc from home to each pin, and the few numbers beside it.
 */
export function buildAtlas({ trips, places, home, today }: BuildAtlasInput): AtlasModel {
  const pins: AtlasPin[] = [];

  trips.forEach((input) => {
    const place = places.get(input.tripId);
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;

    const trip: AtlasTrip = {
      ...input,
      status: tripStatus(input.arrivalDate, input.departureDate, today),
    };

    const existing = pins.find((p) => haversineKm(p, place) <= MERGE_KM);
    if (existing) {
      existing.trips.push(trip);
      return;
    }

    pins.push({
      id: input.tripId,
      lat: place.lat,
      lng: place.lng,
      label: shortLabel(place, input.title),
      status: trip.status,
      visited: false,
      country: countryFromAddress(place.address),
      trips: [trip],
    });
  });

  pins.forEach((pin) => {
    pin.trips.sort(compareTrips);
    pin.status = pin.trips[0].status;
    pin.id = pin.trips[0].tripId;
    pin.visited = pin.trips.some((t) => t.status !== 'upcoming');
  });

  // Lead trips across the whole atlas decide where the globe opens.
  const focus = [...pins].sort((a, b) => compareTrips(a.trips[0], b.trips[0]))[0] ?? null;

  const homePoint = home ? { lat: home.lat, lng: home.lng } : null;
  const arcs: AtlasArc[] = homePoint
    ? pins
        .filter((pin) => haversineKm(homePoint, pin) >= MIN_ARC_KM)
        .map((pin) => ({
          id: `arc:${pin.id}`,
          from: homePoint,
          to: { lat: pin.lat, lng: pin.lng },
          status: pin.status,
        }))
    : [];

  const countries = new Set(pins.map((p) => p.country).filter(Boolean));
  const visitedCountries = new Set(
    pins.filter((p) => p.visited).map((p) => p.country).filter(Boolean),
  );

  let farthest: AtlasStats['farthest'] = null;
  if (homePoint) {
    pins.forEach((pin) => {
      const km = haversineKm(homePoint, pin);
      if (km >= MIN_ARC_KM && (!farthest || km > farthest.km)) farthest = { label: pin.label, km };
    });
  }

  return {
    pins,
    arcs,
    home: homePoint,
    focusPinId: focus?.id ?? null,
    stats: {
      places: pins.length,
      countries: countries.size,
      visitedCountries: visitedCountries.size,
      farthest,
    },
  };
}

/** One part of the summary sentence; `strong` parts take the foreground ink. */
export interface SummaryPart {
  text: string;
  strong?: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The atlas in a sentence. Prose on purpose: the design system rules out the
 * big-number-small-label stat tile, and a sentence can say "2 more to come",
 * which a tile cannot.
 */
export function atlasSummary(stats: AtlasStats): SummaryPart[] {
  const places: SummaryPart = { text: plural(stats.places, 'place', 'places'), strong: true };
  const planned = stats.countries - stats.visitedCountries;

  if (stats.countries === 0) return [places, { text: ' on the map.' }];

  if (stats.visitedCountries === 0) {
    return [
      { text: plural(stats.countries, 'country', 'countries'), strong: true },
      { text: ' across ' },
      places,
      { text: stats.places === 1 ? ', still to come.' : ', all still to come.' },
    ];
  }

  const visited: SummaryPart = {
    text: plural(stats.visitedCountries, 'country', 'countries'),
    strong: true,
  };
  if (planned === 0) return [visited, { text: ' across ' }, places, { text: ' so far.' }];

  return [
    visited,
    { text: ' so far, ' },
    { text: `${planned} more`, strong: true },
    { text: ' to come, across ' },
    places,
    { text: '.' },
  ];
}
