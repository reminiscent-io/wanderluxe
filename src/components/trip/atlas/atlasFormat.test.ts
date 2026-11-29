import { describe, expect, it } from 'vitest';
import { daysBetween, formatDateRange, tripLeadIn } from './atlasFormat';
import type { AtlasTrip } from './atlasModel';

describe('formatDateRange', () => {
  it('collapses whatever the two dates share', () => {
    expect(formatDateRange('2026-03-03', '2026-03-12')).toBe('Mar 3 – 12, 2026');
    expect(formatDateRange('2026-03-28', '2026-04-04')).toBe('Mar 28 – Apr 4, 2026');
    expect(formatDateRange('2025-12-28', '2026-01-03')).toBe('Dec 28, 2025 – Jan 3, 2026');
    expect(formatDateRange('2026-03-03', '2026-03-03')).toBe('Mar 3, 2026');
  });

  it('handles a missing end and unparseable input', () => {
    expect(formatDateRange('2026-03-03', null)).toBe('Mar 3, 2026');
    expect(formatDateRange(null, null)).toBe('');
    expect(formatDateRange('soon', '2026-03-03')).toBe('');
  });
});

describe('daysBetween', () => {
  it('counts whole days across a month and a DST change', () => {
    expect(daysBetween('2026-11-29', '2027-01-14')).toBe(46);
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(daysBetween('2026-11-29', '2026-11-29')).toBe(0);
  });
});

describe('tripLeadIn', () => {
  const trip = (status: AtlasTrip['status'], arrivalDate: string): AtlasTrip => ({
    tripId: 't',
    title: 't',
    arrivalDate,
    departureDate: arrivalDate,
    status,
  });

  it('counts down to an upcoming trip', () => {
    expect(tripLeadIn(trip('upcoming', '2027-01-14'), '2026-11-29')).toBe('In 46 days');
    expect(tripLeadIn(trip('upcoming', '2026-11-30'), '2026-11-29')).toBe('Tomorrow');
  });

  it('says Now for a trip under way and nothing for a past one', () => {
    expect(tripLeadIn(trip('current', '2026-11-25'), '2026-11-29')).toBe('Now');
    expect(tripLeadIn(trip('past', '2025-01-01'), '2026-11-29')).toBeNull();
  });
});
