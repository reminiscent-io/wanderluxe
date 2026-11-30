import { describe, expect, it } from 'vitest';
import {
  atlasSummary,
  buildAtlas,
  countryFromAddress,
  localToday,
  tripStatus,
  type AtlasPlace,
  type AtlasTripInput,
} from './atlasModel';

const TODAY = '2026-11-29';

const place = (lat: number, lng: number, name: string, address: string): AtlasPlace => ({
  lat,
  lng,
  name,
  address,
});

const NEW_YORK = place(40.7128, -74.006, 'New York', 'New York, NY, USA');
const TOKYO = place(35.6762, 139.6503, 'Tokyo', 'Tokyo, Japan');
const TOKYO_SHIBUYA = place(35.6595, 139.7005, 'Shibuya', 'Shibuya, Tokyo, Japan');
const LISBON = place(38.7223, -9.1393, 'Lisbon', 'Lisbon, Portugal');
const ROME = place(41.9028, 12.4964, 'Rome', 'Rome, Italy');

const trip = (tripId: string, arrivalDate: string, departureDate: string): AtlasTripInput => ({
  tripId,
  title: tripId,
  arrivalDate,
  departureDate,
});

describe('tripStatus', () => {
  it('compares floating dates as strings, inclusive of both ends', () => {
    expect(tripStatus('2026-11-30', '2026-12-05', TODAY)).toBe('upcoming');
    expect(tripStatus('2026-11-20', '2026-11-28', TODAY)).toBe('past');
    expect(tripStatus('2026-11-29', '2026-12-02', TODAY)).toBe('current');
    expect(tripStatus('2026-11-20', '2026-11-29', TODAY)).toBe('current');
  });

  it('reads the date part of a timestamp and tolerates a missing end', () => {
    expect(tripStatus('2026-11-01T00:00:00Z', null, TODAY)).toBe('past');
  });
});

describe('localToday', () => {
  it('formats the local calendar date, not the UTC one', () => {
    expect(localToday(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('countryFromAddress', () => {
  it('takes the last part and drops postal codes', () => {
    expect(countryFromAddress('Tokyo, Japan')).toBe('Japan');
    expect(countryFromAddress('1 Raffles Place, Singapore 048616')).toBe('Singapore');
    expect(countryFromAddress('Japan')).toBe('Japan');
    expect(countryFromAddress(null)).toBeNull();
  });
});

describe('buildAtlas', () => {
  const trips = [
    trip('tokyo-next', '2027-01-14', '2027-01-24'),
    trip('tokyo-old', '2023-04-01', '2023-04-10'),
    trip('lisbon', '2026-05-02', '2026-05-09'),
    trip('rome', '2025-09-10', '2025-09-18'),
    trip('nowhere', '2025-01-01', '2025-01-05'),
  ];
  const places = new Map<string, AtlasPlace | null>([
    ['tokyo-next', TOKYO],
    ['tokyo-old', TOKYO_SHIBUYA],
    ['lisbon', LISBON],
    ['rome', ROME],
    ['nowhere', null],
  ]);

  const model = buildAtlas({ trips, places, home: NEW_YORK, today: TODAY });

  it('gives each place one pin and skips trips that did not resolve', () => {
    expect(model.pins).toHaveLength(3);
    expect(model.stats.places).toBe(3);
  });

  it('merges nearby trips into one pin led by the trip that matters next', () => {
    const tokyo = model.pins.find((p) => p.country === 'Japan')!;
    expect(tokyo.trips.map((t) => t.tripId)).toEqual(['tokyo-next', 'tokyo-old']);
    expect(tokyo.id).toBe('tokyo-next');
    expect(tokyo.status).toBe('upcoming');
    // An old trip here means the place has been visited, whatever comes next.
    expect(tokyo.visited).toBe(true);
  });

  it('opens on the next upcoming trip when nothing is under way', () => {
    expect(model.focusPinId).toBe('tokyo-next');
  });

  it('prefers a trip under way over an upcoming one', () => {
    const withCurrent = buildAtlas({
      trips: [...trips, trip('now', '2026-11-25', '2026-12-02')],
      places: new Map([...places, ['now', ROME]]),
      home: NEW_YORK,
      today: TODAY,
    });
    expect(withCurrent.focusPinId).toBe('now');
  });

  it('falls back to the most recent past trip', () => {
    const pastOnly = buildAtlas({
      trips: trips.filter((t) => t.tripId !== 'tokyo-next'),
      places,
      home: null,
      today: TODAY,
    });
    expect(pastOnly.focusPinId).toBe('lisbon');
  });

  it('draws one arc from home to each pin', () => {
    expect(model.arcs).toHaveLength(3);
    expect(model.arcs.every((a) => a.from.lat === NEW_YORK.lat)).toBe(true);
    expect(model.arcs.find((a) => a.id === 'arc:tokyo-next')?.status).toBe('upcoming');
  });

  it('draws no arcs without a home, and none to home itself', () => {
    expect(buildAtlas({ trips, places, home: null, today: TODAY }).arcs).toHaveLength(0);

    const staycation = buildAtlas({
      trips: [trip('home', '2025-01-01', '2025-01-03')],
      places: new Map([['home', NEW_YORK]]),
      home: NEW_YORK,
      today: TODAY,
    });
    expect(staycation.arcs).toHaveLength(0);
    expect(staycation.stats.farthest).toBeNull();
  });

  it('counts countries, and separately the ones already visited', () => {
    expect(model.stats.countries).toBe(3);
    expect(model.stats.visitedCountries).toBe(3);

    const planned = buildAtlas({
      trips: [trip('tokyo-next', '2027-01-14', '2027-01-24'), trip('rome', '2025-09-10', '2025-09-18')],
      places,
      home: null,
      today: TODAY,
    });
    expect(planned.stats.countries).toBe(2);
    expect(planned.stats.visitedCountries).toBe(1);
  });

  it('names the place farthest from home', () => {
    expect(model.stats.farthest?.label).toBe('Tokyo');
    expect(model.stats.farthest?.km).toBeGreaterThan(10_000);
  });
});

describe('atlasSummary', () => {
  const sentence = (stats: Parameters<typeof atlasSummary>[0]) =>
    atlasSummary(stats)
      .map((part) => part.text)
      .join('');
  const stats = (
    countries: number,
    visitedCountries: number,
    places: number,
  ): Parameters<typeof atlasSummary>[0] => ({ countries, visitedCountries, places, farthest: null });

  it('reads as a sentence in each state', () => {
    expect(sentence(stats(6, 6, 9))).toBe('6 countries across 9 places so far.');
    expect(sentence(stats(8, 6, 11))).toBe('6 countries so far, 2 more to come, across 11 places.');
    expect(sentence(stats(2, 0, 3))).toBe('2 countries across 3 places, all still to come.');
    expect(sentence(stats(1, 0, 1))).toBe('1 country across 1 place, still to come.');
    expect(sentence(stats(0, 0, 4))).toBe('4 places on the map.');
  });
});
