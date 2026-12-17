/*
  # A free submission is not accepted until its badge is verified

  Until now a free submission went straight into the review queue ('pending'),
  an admin was emailed about it, and the badge was only looked at after the
  approval. Now the badge comes first:

    unverified      submitted, no badge found. Not in the review queue, no
                    admin email, cannot be approved.
    pending         the badge is verified (or the listing is paid or waived):
                    ready for review. The admin email goes out here.

  Enforced by the same trigger as the rest of the badge rule, so every way a
  listing is created or approved obeys it. 'badge_required' keeps its meaning:
  a listing that was accepted and has no badge on its site now.

  `admin_notified_at` records the one "new submission" email per listing; the
  badge-emails function sends it when a listing is 'pending' and this is null.
*/

-- Everything submitted before this already had its admin email: the default
-- fills those rows without an UPDATE (which would fire every trigger and touch
-- updated_at on the whole table), and is dropped for the rows that follow.
ALTER TABLE software_submissions ADD COLUMN IF NOT EXISTS admin_notified_at timestamptz DEFAULT now();
ALTER TABLE software_submissions ALTER COLUMN admin_notified_at DROP DEFAULT;

ALTER TABLE software_submissions DROP CONSTRAINT IF EXISTS valid_status;
ALTER TABLE software_submissions ADD CONSTRAINT valid_status
  CHECK (status = ANY (ARRAY['unverified'::text, 'pending'::text, 'approved'::text, 'rejected'::text, 'badge_required'::text, 'adult'::text]));

CREATE OR REPLACE FUNCTION enforce_free_badge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  is_free boolean := coalesce(NEW.tier, 'free') NOT IN ('featured', 'premium');
  is_adult boolean := is_adult_category(NEW.category);
  no_badge boolean;
  needs boolean;
  owner_tier text;
BEGIN
  -- One spelling in the table, and 'adult' is only ever a flavour of approved:
  -- fold it back so the badge rule below reasons about two states, not three.
  IF is_adult THEN NEW.category := 'Adult'; END IF;
  IF NEW.status = 'adult' THEN NEW.status := 'approved'; END IF;

  IF TG_OP = 'UPDATE' THEN
    -- The badge was there and is gone: three days to put it back.
    IF OLD.badge_verified_at IS NOT NULL AND NEW.badge_verified_at IS NULL THEN
      NEW.badge_lost_at := now();
      NEW.badge_grace_until := now() + interval '3 days';
      NEW.badge_email_state := NULL;
    END IF;
    -- A paid tier lapsed back to free: a week to add the badge.
    IF coalesce(OLD.tier, 'free') IN ('featured', 'premium') AND is_free
       AND NEW.badge_verified_at IS NULL AND NOT NEW.badge_exempt THEN
      NEW.badge_grace_until := now() + interval '7 days';
      NEW.badge_email_state := NULL;
    END IF;
  END IF;

  no_badge := is_free AND NOT NEW.badge_exempt AND NEW.badge_verified_at IS NULL;
  needs := no_badge AND (NEW.badge_grace_until IS NULL OR NEW.badge_grace_until <= now());

  -- A Featured or Premium account's new listing is inserted as 'free' like any
  -- other. When it would be held back for a badge, it takes the account's tier
  -- instead, as the account's existing listings did when it paid. Only then:
  -- a listing that is live anyway keeps the tier it has.
  IF (needs AND NEW.status IN ('approved', 'badge_required'))
     OR (no_badge AND NEW.status IN ('pending', 'unverified')) THEN
    SELECT t.tier INTO owner_tier
    FROM submission_contacts c
    JOIN user_tokens t ON lower(t.email) = lower(c.email)
    WHERE c.submission_id = NEW.id AND t.tier IN ('featured', 'premium')
    ORDER BY (t.tier = 'premium') DESC
    LIMIT 1;
    IF owner_tier IS NOT NULL THEN
      NEW.tier := owner_tier;
      no_badge := false;
      needs := false;
    END IF;
  END IF;

  -- Not accepted yet: no badge, no review. Grace periods are for listings that
  -- were live, so they do not count here, and approving does not skip the badge.
  IF no_badge AND (
       NEW.status IN ('pending', 'unverified')
       OR (TG_OP = 'UPDATE' AND OLD.status IN ('pending', 'unverified', 'rejected') AND NEW.status IN ('approved', 'badge_required'))
     ) THEN
    NEW.status := 'unverified';
  ELSIF NEW.status = 'unverified' THEN
    NEW.status := 'pending';
  END IF;

  IF NEW.status = 'approved' AND needs THEN
    NEW.status := 'badge_required';
  ELSIF NEW.status = 'badge_required' AND NOT needs THEN
    NEW.status := 'approved';
  END IF;

  -- Live and adult: its own status, which no public reader asks for.
  IF NEW.status = 'approved' AND is_adult THEN NEW.status := 'adult'; END IF;
  RETURN NEW;
END $$;

/**
 * The contact row arrives after the listing, and a Featured or Premium account
 * is recognised by it: look at the listing again once it exists.
 */
CREATE OR REPLACE FUNCTION recheck_badge_on_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE software_submissions SET status = status
  WHERE id = NEW.submission_id AND status = 'unverified';
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION recheck_badge_on_contact() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS recheck_badge_on_contact ON submission_contacts;
CREATE TRIGGER recheck_badge_on_contact
  AFTER INSERT ON submission_contacts
  FOR EACH ROW EXECUTE FUNCTION recheck_badge_on_contact();

-- The checker looks at unverified submissions too: that is how they get in.
CREATE OR REPLACE FUNCTION badge_checks_due(batch integer DEFAULT 8)
RETURNS TABLE (id uuid, url text, status text, badge_verified_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.url, s.status, s.badge_verified_at
  FROM software_submissions s
  WHERE s.status IN ('unverified', 'pending', 'approved', 'adult', 'badge_required')
    AND coalesce(s.tier, 'free') NOT IN ('featured', 'premium')
    AND NOT s.badge_exempt
    AND (
      s.badge_checked_at IS NULL
      OR s.badge_checked_at < now() - CASE
        WHEN s.badge_verified_at IS NOT NULL THEN interval '24 hours'
        WHEN s.status IN ('unverified', 'badge_required') AND s.badge_email_at < now() - interval '30 days' THEN interval '7 days'
        ELSE interval '12 hours'
      END
    )
  ORDER BY s.badge_checked_at NULLS FIRST, s.created_at
  LIMIT greatest(1, least(batch, 50));
$$;

DROP INDEX IF EXISTS idx_submissions_badge_due;
CREATE INDEX idx_submissions_badge_due
  ON software_submissions (badge_checked_at NULLS FIRST)
  WHERE status IN ('unverified', 'pending', 'approved', 'adult', 'badge_required');

-- The weekly digest tells an owner about these too.
CREATE OR REPLACE FUNCTION public.digest_owned_listings(p_emails text[], p_since timestamptz)
RETURNS TABLE (
  email text, id uuid, title text, status text, tier text, management_token text,
  badge_verified_at timestamptz, badge_exempt boolean, badge_grace_until timestamptz,
  views bigint, clicks bigint, votes bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(c.email), s.id, s.title, s.status, s.tier, s.management_token,
         s.badge_verified_at, s.badge_exempt, s.badge_grace_until,
         coalesce((SELECT sum(views) FROM submission_analytics_daily a WHERE a.submission_id = s.id AND a.date >= p_since::date), 0)::bigint,
         coalesce((SELECT sum(clicks) FROM submission_analytics_daily a WHERE a.submission_id = s.id AND a.date >= p_since::date), 0)::bigint,
         coalesce((SELECT count(*) FROM votes v WHERE v.submission_id = s.id AND v.vote_type = 'upvote' AND v.created_at >= p_since), 0)::bigint
  FROM submission_contacts c
  JOIN software_submissions s ON s.id = c.submission_id
  WHERE lower(c.email) = ANY (p_emails)
    AND s.status IN ('approved', 'adult', 'badge_required', 'pending', 'unverified')
  ORDER BY lower(c.email), s.created_at
$$;

-- What is waiting for review without a badge leaves the queue now.
UPDATE software_submissions SET status = status WHERE status = 'pending';
-- and is announced when it comes back with one.
UPDATE software_submissions SET admin_notified_at = NULL WHERE status = 'unverified';

NOTIFY pgrst, 'reload schema';
