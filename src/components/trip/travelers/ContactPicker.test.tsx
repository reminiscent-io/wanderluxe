import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import ContactPicker from './ContactPicker';

const contact = (name: string, trips: string[]) => ({
  key: `email:${name}@x.com`,
  email: `${name}@x.com`,
  share_first_name: name,
  directions: ['outgoing' as const],
  trip_ids: trips,
  trips_count: trips.length,
});
const contacts = [contact('zoe', ['a', 'b']), contact('amy', ['a']), contact('ben', ['here'])];

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});

describe('ContactPicker', () => {
  it('shows counts, keeps order while searching, and blocks people already on the trip', () => {
    const onPick = vi.fn();
    render(<ContactPicker contacts={contacts} tripId="here" selectedKey={null} onPick={onPick} />);
    fireEvent.click(screen.getByRole('combobox'));
    const rows = () => screen.getAllByRole('option').map((o) => o.textContent);
    expect(rows()).toEqual([
      'Zoezoe@x.com2 shared trips',
      'Amyamy@x.com1 shared trip',
      'BenAlready on this trip1 shared trip',
    ]);

    const search = screen.getByPlaceholderText('Search name or email');
    fireEvent.change(search, { target: { value: 'x.com' } });
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain('Zoe');
    fireEvent.change(search, { target: { value: 'be' } });
    fireEvent.click(screen.getByRole('option'));
    expect(onPick).not.toHaveBeenCalled();

    fireEvent.change(search, { target: { value: 'amy' } });
    fireEvent.click(screen.getByRole('option'));
    expect(onPick).toHaveBeenCalledWith(contacts[1]);
  });
});
