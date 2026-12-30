// src/services/contactsService.ts
import { supabase } from "@/integrations/supabase/client";

export type ConnectedContact = {
  key: string;               // "user:<uuid>" or "email:<lowercase>"
  user_id?: string | null;
  email?: string | null;
  profile_full_name?: string | null; // from profiles
  share_first_name?: string | null;  // from trip_shares
  share_last_name?: string | null;   // from trip_shares
  directions: ("incoming" | "outgoing")[];
  /** Trips both of you are on, whoever owns them. */
  trip_ids: string[];
  trips_count: number;
  /**
   * Email read off any trip you share, for contacts who invited you and whom you
   * never invited. Kept apart from `email`, which Profile uses to edit share rows.
   */
  known_email?: string | null;
};

const titleCase = (s: string) =>
  s.replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

const nameFromEmail = (email?: string | null) => {
  if (!email) return null;
  const local = email.split("@")[0] ?? "";
  if (!local) return null;
  return titleCase(local.replace(/[._-]+/g, " "));
};

export const pickBestName = (c: ConnectedContact) => {
  if (c.profile_full_name && c.profile_full_name.trim()) return c.profile_full_name.trim();
  const fromShare = `${c.share_first_name ?? ""} ${c.share_last_name ?? ""}`.trim();
  if (fromShare) return titleCase(fromShare);
  return nameFromEmail(c.email) ?? "Traveler";
};

export const initialsFor = (c: ConnectedContact) => {
  const n = pickBestName(c);
  if (!n) return (c.email ?? "U").slice(0, 2).toUpperCase();
  const parts = n.split(" ").filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

type ShareRow = {
  trip_id: string;
  created_at: string;
  shared_by_user_id: string | null;
  shared_with_user_id: string | null;
  shared_with_email: string | null;
  first_name: string | null;
  last_name: string | null;
};

const SHARE_COLUMNS =
  "trip_id, created_at, shared_by_user_id, shared_with_user_id, shared_with_email, first_name, last_name";

type BuildContactsInput = {
  myId: string;
  myEmail: string;
  myTripIds: string[];
  /** Rows naming me as the recipient. */
  incoming: ShareRow[];
  /** Every share row on my trips and on the trips shared with me. */
  shares: ShareRow[];
  /** profiles.full_name by user id. */
  profileNames: Record<string, string | null>;
};

const normEmail = (email?: string | null) => (email ?? "").trim().toLowerCase();

/** Most shared trips first, then by name. */
export function compareContacts(a: ConnectedContact, b: ConnectedContact): number {
  return (
    b.trips_count - a.trips_count ||
    pickBestName(a).localeCompare(pickBestName(b), undefined, { sensitivity: "base" }) ||
    (a.email ?? a.key).localeCompare(b.email ?? b.key)
  );
}

export function buildContacts({
  myId,
  myEmail,
  myTripIds,
  incoming,
  shares,
  profileNames,
}: BuildContactsInput): ConnectedContact[] {
  // One person can have rows with and without a linked account; the email joins them.
  const userIdByEmail = new Map<string, string>();
  const emailByUserId = new Map<string, string>();
  for (const r of shares) {
    const email = normEmail(r.shared_with_email);
    if (!email || !r.shared_with_user_id) continue;
    userIdByEmail.set(email, r.shared_with_user_id);
    emailByUserId.set(r.shared_with_user_id, email);
  }

  const keyFor = (userId: string | null, rawEmail?: string | null): string | null => {
    const email = normEmail(rawEmail);
    const id = userId ?? userIdByEmail.get(email);
    // Owners hold a share row on their own trips, so skip myself.
    if (id === myId || (email && email === normEmail(myEmail))) return null;
    if (id) return `user:${id}`;
    return email ? `email:${email}` : null;
  };

  const contacts = new Map<string, ConnectedContact>();
  const touch = (key: string, dir: "incoming" | "outgoing"): ConnectedContact => {
    const userId = key.startsWith("user:") ? key.slice(5) : null;
    const c = contacts.get(key) ?? {
      key,
      user_id: userId,
      profile_full_name: userId ? profileNames[userId] ?? null : null,
      known_email: userId ? emailByUserId.get(userId) ?? null : null,
      directions: [],
      trip_ids: [],
      trips_count: 0,
    };
    if (!c.directions.includes(dir)) c.directions.push(dir);
    contacts.set(key, c);
    return c;
  };

  const mine = new Set(myTripIds);
  const outgoing = shares
    .filter((r) => mine.has(r.trip_id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const r of outgoing) {
    const key = keyFor(r.shared_with_user_id, r.shared_with_email);
    if (!key) continue;
    const c = touch(key, "outgoing");
    // Newest row wins, but a blank never erases a value.
    c.email = normEmail(r.shared_with_email) || c.email;
    if (r.first_name?.trim() || r.last_name?.trim()) {
      c.share_first_name = r.first_name;
      c.share_last_name = r.last_name;
    }
  }
  for (const r of incoming) {
    const key = keyFor(r.shared_by_user_id);
    if (key) touch(key, "incoming");
  }

  const tripsByKey = new Map<string, Set<string>>();
  const addTrip = (key: string | null, tripId: string) => {
    if (!key) return;
    tripsByKey.set(key, (tripsByKey.get(key) ?? new Set<string>()).add(tripId));
  };
  for (const r of shares) addTrip(keyFor(r.shared_with_user_id, r.shared_with_email), r.trip_id);
  for (const r of incoming) addTrip(keyFor(r.shared_by_user_id), r.trip_id);

  for (const c of contacts.values()) {
    c.trip_ids = Array.from(tripsByKey.get(c.key) ?? []);
    c.trips_count = c.trip_ids.length;
  }
  return Array.from(contacts.values()).sort(compareContacts);
}

async function fetchProfileNames(userIds: string[]): Promise<Record<string, string | null>> {
  if (!userIds.length) return {};
  const { data, error } = await supabase.from("profiles").select("id, full_name").in("id", userIds);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.full_name]));
}

export async function getConnectedContacts(): Promise<ConnectedContact[]> {
  const { data: me } = await supabase.auth.getUser();
  const user = me?.user;
  if (!user) return [];

  const myEmail = normEmail(user.email);
  const [tripsRes, incomingRes] = await Promise.all([
    supabase.from("trips").select("trip_id").eq("user_id", user.id),
    supabase.from("trip_shares").select(SHARE_COLUMNS).ilike("shared_with_email", myEmail),
  ]);
  if (tripsRes.error) throw tripsRes.error;
  if (incomingRes.error) throw incomingRes.error;

  const myTripIds = (tripsRes.data ?? []).map((t) => t.trip_id);
  const incoming: ShareRow[] = incomingRes.data ?? [];
  const tripIds = Array.from(new Set([...myTripIds, ...incoming.map((r) => r.trip_id)]));
  if (!tripIds.length) return [];

  const { data, error } = await supabase
    .from("trip_shares")
    .select(SHARE_COLUMNS)
    .in("trip_id", tripIds);
  if (error) throw error;
  const shares: ShareRow[] = data ?? [];

  const userIds = new Set<string>();
  for (const r of shares) if (r.shared_with_user_id) userIds.add(r.shared_with_user_id);
  for (const r of incoming) if (r.shared_by_user_id) userIds.add(r.shared_by_user_id);
  const profileNames = await fetchProfileNames(Array.from(userIds));

  return buildContacts({ myId: user.id, myEmail, myTripIds, incoming, shares, profileNames });
}
