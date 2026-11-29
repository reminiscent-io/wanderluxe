import type { AtlasTrip } from './atlasModel';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface DateParts {
  y: number;
  m: number;
  d: number;
}

/** Split a floating YYYY-MM-DD by hand; `Date.parse` would read it as UTC. */
function parts(value: string | null): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!match) return null;
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  return { y: Number(match[1]), m, d: Number(match[3]) };
}

/** "Mar 3 – 12, 2026", "Mar 28 – Apr 4, 2026", "Dec 28, 2025 – Jan 3, 2026". */
export function formatDateRange(arrival: string | null, departure: string | null): string {
  const a = parts(arrival);
  const b = parts(departure) ?? a;
  if (!a || !b) return '';
  const month = (p: DateParts) => MONTHS[p.m - 1];

  if (a.y === b.y && a.m === b.m && a.d === b.d) return `${month(a)} ${a.d}, ${a.y}`;
  if (a.y !== b.y) return `${month(a)} ${a.d}, ${a.y} – ${month(b)} ${b.d}, ${b.y}`;
  if (a.m !== b.m) return `${month(a)} ${a.d} – ${month(b)} ${b.d}, ${a.y}`;
  return `${month(a)} ${a.d} – ${b.d}, ${a.y}`;
}

/** Whole days from `today` to `date`, both floating YYYY-MM-DD. */
export function daysBetween(today: string, date: string | null): number | null {
  const a = parts(today);
  const b = parts(date);
  if (!a || !b) return null;
  // Date.UTC on both sides: only the difference is used, so no zone leaks in.
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/** The short lead-in on a pin's label: "Now", "In 12 days", "Tomorrow". */
export function tripLeadIn(trip: AtlasTrip, today: string): string | null {
  if (trip.status === 'current') return 'Now';
  if (trip.status === 'past') return null;
  const days = daysBetween(today, trip.arrivalDate);
  if (days == null || days < 0) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}
