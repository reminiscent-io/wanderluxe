-- Close privilege holes reachable with the public anon key or any signed-in
-- user's JWT. Found from the Supabase security advisors plus a read of the live
-- grants, policies and function bodies.
--
-- Rollback notes sit with each section.

-- 1. profiles: clients may write only the columns the app writes ------------
--
-- The insert policy only checks id = auth.uid(), and the browser creates the
-- row (there is no auth.users trigger). So an account with no profile row could
-- insert its own with is_admin = true. The update policy pins is_admin but
-- nothing else, so any user could set subscription_tier, lift
-- ai_imports_limit, or point stripe_customer_id at someone else's customer and
-- open their billing portal. Column grants close both.
--
-- mark_discovery_seen() is SECURITY INVOKER, hence discovery_state/updated_at.
-- Stripe, admin and account-deletion writes use the service role.
--
-- Rollback: GRANT ALL ON public.profiles TO anon, authenticated;

REVOKE ALL ON public.profiles FROM anon, authenticated;

GRANT INSERT (id, created_at, updated_at, last_login_at, username, full_name,
              initials, avatar_url, home_location, discovery_state)
  ON public.profiles TO authenticated;
GRANT UPDATE (updated_at, last_login_at, username, full_name,
              initials, avatar_url, home_location, discovery_state)
  ON public.profiles TO authenticated;

-- profiles_select_policy is USING (true), so anyone holding the anon key could
-- list every user's home location, admin flag and Stripe IDs. Signed-out
-- visitors need only the names and avatars shown on public trips.
GRANT SELECT (id, full_name, avatar_url) ON public.profiles TO anon;
GRANT SELECT ON public.profiles TO authenticated;

-- 2. trips: editors can't take ownership, users can't self-publish ----------
--
-- trips_update_policy lets anyone with edit access write any column, so an
-- invited editor could set user_id to themselves. is_public puts a trip on
-- /explore and in the sitemap, which is an operator decision.
--
-- current_user is the client role for PostgREST calls and postgres inside
-- SECURITY DEFINER functions (copy_public_trip), which pass through.
--
-- Rollback: DROP TRIGGER trips_guard_ownership ON public.trips;

CREATE OR REPLACE FUNCTION public.trips_guard_ownership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'A trip''s owner cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.is_public IS TRUE
     AND (TG_OP = 'INSERT' OR OLD.is_public IS NOT TRUE)
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Only admins can publish a trip'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trips_guard_ownership ON public.trips;
CREATE TRIGGER trips_guard_ownership
  BEFORE INSERT OR UPDATE ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.trips_guard_ownership();

-- 3. trip_shares: don't publish traveler emails with a public trip ----------
--
-- can_access_trip() is true for everyone on a public trip, so its share rows,
-- shared_with_email included, were readable signed out. On a public trip only
-- people who can edit it, or the person a row is about, see share rows.
--
-- Rollback: recreate with
--   USING (can_access_trip(trip_id)
--          OR lower(shared_with_email) = lower(auth.jwt() ->> 'email'))

DROP POLICY IF EXISTS trip_shares_select_policy ON public.trip_shares;
CREATE POLICY trip_shares_select_policy ON public.trip_shares
  FOR SELECT
  USING (
    can_edit_trip(trip_id)
    OR lower(shared_with_email) = lower(auth.jwt() ->> 'email')
    OR (
      can_access_trip(trip_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.trips t
        WHERE t.trip_id = trip_shares.trip_id AND t.is_public = true
      )
    )
  );

-- 4. SECURITY DEFINER functions callable by the wrong roles -----------------
--
-- Rollback: GRANT EXECUTE ON FUNCTION <name> TO anon, authenticated;

-- Inserts stays and flights into any trip id with no access check. Nothing
-- calls it.
REVOKE EXECUTE ON FUNCTION public.map_extraction_to_tables(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

-- Turns an email into a user id. Sharing needs it signed in; signed out it
-- tells anyone whether an address has an account.
REVOKE EXECUTE ON FUNCTION public.get_user_id_by_email(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_id_by_email(text)
  TO authenticated, service_role;

-- These treat a NULL auth.uid() as the service role, but anon is NULL too, so
-- anyone could spend another user's chat window or daily imports.
REVOKE EXECUTE ON FUNCTION public.increment_ai_usage(uuid, date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.increment_ai_import_usage(uuid, date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_ai_usage(uuid, date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_ai_import_usage(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_ai_usage(uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_ai_import_usage(uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_usage(uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_import_usage(uuid, date) TO authenticated, service_role;

-- 5. Pin search_path on the two functions the linter flags ------------------

ALTER FUNCTION public.ensure_unique_public_slug() SET search_path = public;
ALTER FUNCTION public.rename_public_trip(text, text, text) SET search_path = public;
