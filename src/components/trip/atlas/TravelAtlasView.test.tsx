import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { buildAtlas, type AtlasPlace } from './atlasModel';
import TravelAtlasView from './TravelAtlasView';
import { tripLocator } from './useTravelAtlas';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

// The globe needs WebGL; the section around it is what this file tests.
const flyTo = vi.fn();
vi.mock('./AtlasGlobe', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef(function GlobeStub(
      props: { activePinId: string | null },
      ref: React.Ref<{ flyTo: (id: string) => void }>,
    ) {
      React.useImperativeHandle(ref, () => ({ flyTo }));
      return <div data-testid="globe" data-active={props.activePinId ?? ''} />;
    }),
  };
});

const TODAY = '2026-11-29';
const place = (lat: number, lng: number, name: string, address: string): AtlasPlace => ({
  lat,
  lng,
  name,
  address,
});

const trips = [
  { tripId: 'tokyo', title: 'Tokyo', arrivalDate: '2027-01-14', departureDate: '2027-01-24' },
  { tripId: 'lisbon', title: 'Lisbon', arrivalDate: '2026-05-02', departureDate: '2026-05-09' },
];
const places = new Map([
  ['tokyo', place(35.6762, 139.6503, 'Tokyo', 'Tokyo, Japan')],
  ['lisbon', place(38.7223, -9.1393, 'Lisbon', 'Lisbon, Portugal')],
]);
const home = place(40.7128, -74.006, 'New York', 'New York, NY, USA');

function renderView(overrides: Partial<React.ComponentProps<typeof TravelAtlasView>> = {}) {
  const model = buildAtlas({ trips, places, home, today: TODAY });
  return render(
    <MemoryRouter>
      <TravelAtlasView model={model} today={TODAY} onOpenTrip={vi.fn()} {...overrides} />
    </MemoryRouter>,
  );
}

describe('TravelAtlasView', () => {
  it('shows the counts the globe backs up', () => {
    renderView();
    expect(screen.getByRole('heading', { name: 'Your atlas' })).toBeInTheDocument();
    const summary = screen.getByText(/Farthest from home/);
    expect(summary).toHaveTextContent('1 country so far, 1 more to come, across 2 places.');
    expect(summary).toHaveTextContent(/Farthest from home: Tokyo, [\d,]+ (mi|km)\./);
  });

  it('opens on the next trip and turns the globe when a shortcut is pressed', () => {
    renderView();
    expect(screen.getByTestId('globe')).toHaveAttribute('data-active', 'tokyo');
    expect(screen.getByRole('button', { name: /In 46 days\s*Tokyo/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: /Latest\s*Lisbon/ }));
    expect(flyTo).toHaveBeenCalledWith('lisbon');
    expect(screen.getByTestId('globe')).toHaveAttribute('data-active', 'lisbon');
  });

  it('asks for a home base only when the profile has none', () => {
    const noHome = buildAtlas({ trips, places, home: null, today: TODAY });
    renderView({ model: noHome, homeMissing: true });
    expect(screen.getByRole('link', { name: 'Add your home base' })).toHaveAttribute('href', '/profile');
    expect(screen.queryByText(/Farthest from home/)).not.toBeInTheDocument();
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
  });

  it('explains an empty globe instead of showing zeroes', () => {
    const empty = buildAtlas({ trips: [], places: new Map(), home: null, today: TODAY });
    renderView({ model: empty, loading: true });
    expect(screen.getByText('Finding your trips on the map…')).toBeInTheDocument();
    expect(screen.queryByText(/0 places/)).not.toBeInTheDocument();
    expect(screen.queryByText('Been')).not.toBeInTheDocument();
  });
});

describe('tripLocator', () => {
  it('prefers the exact place, then the picked place name, then the trip name', () => {
    expect(
      tripLocator({ trip_id: 't', destination: 'Honeymoon', primary_destination_place_id: ' abc ' }),
    ).toEqual({ kind: 'place', placeId: 'abc' });
    expect(
      tripLocator({ trip_id: 't', destination: 'Honeymoon', primary_destination: 'Kyoto, Japan' }),
    ).toEqual({ kind: 'text', query: 'Kyoto, Japan' });
    expect(tripLocator({ trip_id: 't', destination: 'Lisbon' })).toEqual({ kind: 'text', query: 'Lisbon' });
    expect(tripLocator({ trip_id: 't', destination: '  ' })).toBeNull();
  });
});
