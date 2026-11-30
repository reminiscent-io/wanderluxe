import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { tripTitle } from '@/utils/tripUrl';
import { locatorKey } from '../map/placeLocator';
import { resolveLocators } from '../map/usePlaceCoordinates';
import type { PlaceLocator } from '../map/stopModel';
import {
  buildAtlas,
  localToday,
  type AtlasModel,
  type AtlasPlace,
  type AtlasTripInput,
} from './atlasModel';

/** The trip columns the atlas reads; both own and shared trips carry them. */
export interface AtlasSourceTrip {
  trip_id: string;
  destination: string;
  title?: string | null;
  primary_destination?: string | null;
  primary_destination_place_id?: string | null;
  arrival_date?: string | null;
  departure_date?: string | null;
}

/**
 * Smaller than the proxy's 100-item cap on purpose. The proxy drops every
 * uncached lookup in a batch that would exceed the caller's hourly budget (60),
 * so one 80-trip batch would resolve nothing, on every visit, for ever. At 25 a
 * batch, each one that fits is cached and the rest land on a later visit.
 */
const ATLAS_CHUNK = 25;

/**
 * A place_id is exact. Without one, the picked place name is a better query
 * than the trip's free-text name ("Honeymoon!" geocodes nowhere useful).
 */
export function tripLocator(trip: AtlasSourceTrip): PlaceLocator | null {
  const placeId = trip.primary_destination_place_id?.trim();
  if (placeId) return { kind: 'place', placeId };
  const query = (trip.primary_destination || trip.destination || '').trim();
  return query ? { kind: 'text', query } : null;
}

export interface TravelAtlasData {
  model: AtlasModel;
  today: string;
  loading: boolean;
  /** True once we know the profile has no home base saved. */
  homeMissing: boolean;
}

/**
 * Everything the atlas section needs: where each trip is, where home is, and
 * the model built from both. Needs no schema change: trips already carry a
 * destination place, the profile already carries a home base, and the shared
 * place_coordinates cache does the geocoding.
 */
export function useTravelAtlas(trips: AtlasSourceTrip[], userId: string | undefined): TravelAtlasData {
  const today = useMemo(() => localToday(), []);

  const { data: homeLocation, isFetched: homeFetched } = useQuery({
    queryKey: ['profile-home-location', userId],
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('home_location')
        .eq('id', userId!)
        .maybeSingle();
      if (error) throw error;
      return data?.home_location?.trim() || null;
    },
  });

  const homeLocator = useMemo<PlaceLocator | null>(
    () => (homeLocation ? { kind: 'text', query: homeLocation } : null),
    [homeLocation],
  );

  const tripLocators = useMemo(
    () =>
      trips
        .map((trip) => [trip.trip_id, tripLocator(trip)] as const)
        .filter((entry): entry is readonly [string, PlaceLocator] => entry[1] !== null),
    [trips],
  );

  // Distinct and sorted, so the query key is stable however the trips arrive.
  const entries = useMemo(() => {
    const byKey = new Map<string, PlaceLocator>();
    tripLocators.forEach(([, locator]) => byKey.set(locatorKey(locator), locator));
    if (homeLocator) byKey.set(locatorKey(homeLocator), homeLocator);
    return Array.from(byKey).sort(([a], [b]) => a.localeCompare(b));
  }, [tripLocators, homeLocator]);

  const signature = entries.map(([key]) => key).join('|');

  const { data: coords, isLoading } = useQuery({
    queryKey: ['atlas-coordinates', signature],
    enabled: entries.length > 0,
    // A place does not move, and the server caches it for everyone.
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    queryFn: () => resolveLocators(entries, ATLAS_CHUNK),
  });

  const model = useMemo(() => {
    const places = new Map<string, AtlasPlace | null>();
    tripLocators.forEach(([tripId, locator]) => {
      places.set(tripId, coords?.get(locatorKey(locator)) ?? null);
    });

    const inputs: AtlasTripInput[] = trips.map((trip) => ({
      tripId: trip.trip_id,
      title: tripTitle(trip),
      arrivalDate: trip.arrival_date ?? null,
      departureDate: trip.departure_date ?? null,
    }));

    return buildAtlas({
      trips: inputs,
      places,
      home: homeLocator ? (coords?.get(locatorKey(homeLocator)) ?? null) : null,
      today,
    });
  }, [trips, tripLocators, coords, homeLocator, today]);

  return {
    model,
    today,
    loading: isLoading,
    homeMissing: homeFetched && !homeLocation,
  };
}
