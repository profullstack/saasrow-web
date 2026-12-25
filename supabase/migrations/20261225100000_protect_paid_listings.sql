/*
  # A paid listing is not rejected, deleted or held by accident

  1. listing_is_paid(): is money (or a granted tier) behind this listing? The
     admin-submissions function refuses to reject or delete one unless the admin
     confirms that it is paid.
  2. A rejected listing that is then paid for goes back to the review queue
     instead of staying rejected.
  3. A payment names the listing it is for (coinpay_orders.submission_id). It
     counts for that listing even when the buyer's email is not the listing's
     contact, and is taken back with the term like the buyer's own listings.
*/

CREATE OR REPLACE FUNCTION public.listing_has_paid_tier(p_submission uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM coinpay_orders o
    WHERE o.status = 'paid'
      AND (o.term = 'once' OR o.period_end > now())
      AND (
        o.submission_id = p_submission::text
        OR lower(o.email) IN (
          SELECT lower(email) FROM submission_contacts WHERE submission_id = p_submission
          UNION
          SELECT lower(u.email) FROM software_submissions s JOIN users u ON u.id = s.user_id WHERE s.id = p_submission
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.listing_is_paid(p_submission uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT listing_has_paid_tier(p_submission)
    OR EXISTS (SELECT 1 FROM software_submissions WHERE id = p_submission AND tier IN ('featured', 'premium'))
    OR EXISTS (
      SELECT 1 FROM submission_contacts c JOIN user_tokens t ON lower(t.email) = lower(c.email)
      WHERE c.submission_id = p_submission AND t.tier IN ('featured', 'premium')
    )
$$;
REVOKE ALL ON FUNCTION public.listing_is_paid(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listing_is_paid(uuid) TO service_role;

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
    -- Paid for after it was rejected: a person looks at it again. It is not
    -- live until approved, and the admin is told, but nobody pays into a bin.
    IF OLD.status = 'rejected' AND NEW.status = 'rejected'
       AND coalesce(OLD.tier, 'free') NOT IN ('featured', 'premium') AND NOT is_free THEN
      NEW.status := 'pending';
      NEW.admin_notified_at := NULL;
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

CREATE OR REPLACE FUNCTION public.expire_coinpay_terms()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  buyer record;
  fallback text;
  one_time text;
  listing_ids uuid[];
  n integer := 0;
BEGIN
  FOR buyer IN
    SELECT lower(o.email) AS email,
           (array_agg(o.prior_tier ORDER BY o.period_end DESC))[1] AS prior_tier
    FROM coinpay_orders o
    WHERE o.term <> 'once' AND o.expired_at IS NULL AND o.period_end <= now()
      AND NOT EXISTS (
        SELECT 1 FROM coinpay_orders a
        WHERE lower(a.email) = lower(o.email) AND a.term <> 'once' AND a.period_end > now()
      )
    GROUP BY lower(o.email)
  LOOP
    SELECT CASE WHEN bool_or(tier = 'premium') THEN 'premium'
                WHEN bool_or(tier = 'featured') THEN 'featured' END
      INTO one_time
      FROM coinpay_orders WHERE lower(email) = buyer.email AND term = 'once';

    fallback := CASE
      WHEN one_time = 'premium' OR buyer.prior_tier = 'premium' THEN 'premium'
      WHEN one_time = 'featured' OR buyer.prior_tier = 'featured' THEN 'featured'
      ELSE NULL END;

    SELECT coalesce(array_agg(DISTINCT id), '{}') INTO listing_ids FROM (
      SELECT sc.submission_id AS id FROM submission_contacts sc
        WHERE lower(sc.email) = buyer.email AND sc.submission_id IS NOT NULL
      UNION
      SELECT s.id FROM software_submissions s JOIN users u ON u.id = s.user_id
        WHERE lower(u.email) = buyer.email
      UNION
      -- The listing a payment named, unless its own owner has a paid tier.
      SELECT s.id FROM coinpay_orders o JOIN software_submissions s ON s.id::text = o.submission_id
        WHERE lower(o.email) = buyer.email
          AND NOT EXISTS (
            SELECT 1 FROM submission_contacts c JOIN user_tokens t ON lower(t.email) = lower(c.email)
            WHERE c.submission_id = s.id AND lower(c.email) <> buyer.email AND t.tier IN ('featured', 'premium')
          )
    ) ids;

    IF fallback = 'premium' THEN
      NULL; -- a lifetime Premium outlives any term: nothing to take back
    ELSIF fallback = 'featured' THEN
      UPDATE user_tokens SET tier = 'featured' WHERE lower(email) = buyer.email;
      UPDATE software_submissions
        SET tier = 'featured', homepage_featured = false, newsletter_featured = false
        WHERE id = ANY(listing_ids) AND tier = 'premium';
    ELSE
      UPDATE software_submissions
        SET tier = 'free', homepage_featured = false, newsletter_featured = false,
            analytics_enabled = false, monthly_analytics_enabled = false,
            social_media_mentions = false, category_logo_enabled = false
        WHERE id = ANY(listing_ids);
      DELETE FROM user_tokens WHERE lower(email) = buyer.email;
    END IF;

    UPDATE coinpay_orders SET expired_at = now()
      WHERE lower(email) = buyer.email AND term <> 'once' AND expired_at IS NULL AND period_end <= now();
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$function$;

NOTIFY pgrst, 'reload schema';
