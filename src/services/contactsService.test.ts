import { describe, it, expect, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { buildContacts, pickBestName } from './contactsService';

type Shares = Parameters<typeof buildContacts>[0]['shares'];

const share = (trip_id: string, over: Partial<Shares[number]> = {}): Shares[number] => ({
  trip_id,
  created_at: '2026-01-01',
  shared_by_user_id: 'me',
  shared_with_user_id: null,
  shared_with_email: null,
  first_name: null,
  last_name: null,
  ...over,
});
const base = { myId: 'me', myEmail: 'me@x.com', incoming: [] as Shares, profileNames: {} };

describe('buildContacts', () => {
  it('sorts by shared trips, then name ignoring case', () => {
    const list = buildContacts({
      ...base,
      myTripIds: ['t1', 't2'],
      shares: [
        share('t1', { shared_with_email: 'zoe@x.com', first_name: 'zoe' }),
        share('t2', { shared_with_email: 'zoe@x.com', first_name: 'zoe' }),
        share('t1', { shared_with_email: 'c@x.com', first_name: 'Cara' }),
        share('t2', { shared_with_email: 'b@x.com', first_name: 'ben' }),
        share('t2', { shared_with_email: 'a@x.com', first_name: 'Amy' }),
      ],
    });
    expect(list.map((c) => [pickBestName(c), c.trips_count])).toEqual([
      ['Zoe', 2], ['Amy', 1], ['Ben', 1], ['Cara', 1],
    ]);
  });

  it('leaves me out of my own list', () => {
    const own = share('t1', { shared_with_user_id: 'me', shared_with_email: 'me@x.com' });
    expect(buildContacts({ ...base, myTripIds: ['t1'], incoming: [own], shares: [own] })).toEqual([]);
  });

  it('merges rows with and without a linked account', () => {
    const [c, ...rest] = buildContacts({
      ...base,
      myTripIds: ['t1', 't2'],
      shares: [
        share('t1', { shared_with_email: 'amy@x.com', first_name: 'Amy' }),
        share('t2', { shared_with_email: 'Amy@x.com', shared_with_user_id: 'amy' }),
      ],
    });
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ key: 'user:amy', email: 'amy@x.com', share_first_name: 'Amy', trips_count: 2 });
  });

  it("counts a third person's trip without adding strangers", () => {
    const toMe = share('t9', { shared_by_user_id: 'host', shared_with_user_id: 'me', shared_with_email: 'me@x.com' });
    const list = buildContacts({
      ...base,
      myTripIds: ['t1'],
      incoming: [toMe],
      shares: [
        toMe,
        share('t9', { shared_by_user_id: 'host', shared_with_user_id: 'host', shared_with_email: 'host@x.com' }),
        share('t9', { shared_by_user_id: 'host', shared_with_email: 'amy@x.com' }),
        share('t9', { shared_by_user_id: 'host', shared_with_email: 'stranger@x.com' }),
        share('t1', { shared_with_email: 'amy@x.com' }),
      ],
      profileNames: { host: 'Hal Host' },
    });
    expect(list.map((c) => [c.key, c.trips_count])).toEqual([['email:amy@x.com', 2], ['user:host', 1]]);
    expect(list[1].email).toBeUndefined();
    expect(list[1].known_email).toBe('host@x.com');
  });
});
