-- Weekly digest (@profullstack/weekly-digest): top 10 listings of the week,
-- "your listings" for owners, network promo, one-click unsubscribe.
--
-- Everyone with an account, a listing or an active newsletter subscription is
-- subscribed by default (digest_sync_subscribers). They leave with one click
-- (List-Unsubscribe + footer link -> /api/digest/unsubscribe) or flip the
-- toggle on /digest. Bounced, complained or Resend-suppressed addresses are
-- marked 'suppressed' by the weekly-digest edge function's bounce sweep and are
-- never mailed again.
--
-- One issue per ISO week (digest_issues.issue_key UNIQUE); one email per
-- address per issue (digest_sends UNIQUE (issue_id, email), claimed before the
-- send). The edge function is called by pg_cron every 10 minutes and sends a
-- few batches per call, so the list drains over an hour or two.

CREATE TABLE IF NOT EXISTS public.digest_subscribers (
  email         text PRIMARY KEY CHECK (email = lower(email)),
  token         text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  status        text NOT NULL DEFAULT 'subscribed'
                CHECK (status IN ('subscribed', 'unsubscribed', 'suppressed')),
  status_reason text,
  status_at     timestamptz,
  source        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.digest_issues (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_key    text NOT NULL UNIQUE,
  window_since timestamptz NOT NULL,
  window_until timestamptz NOT NULL,
  top          jsonb NOT NULL DEFAULT '[]'::jsonb,
  sent         integer NOT NULL DEFAULT 0,
  failed       integer NOT NULL DEFAULT 0,
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.digest_sends (
  id         bigserial PRIMARY KEY,
  issue_id   uuid NOT NULL REFERENCES public.digest_issues(id) ON DELETE CASCADE,
  email      text NOT NULL,
  resend_id  text,
  error      text,
  last_event text,
  checked_at timestamptz,
  sent_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issue_id, email)
);
CREATE INDEX IF NOT EXISTS digest_sends_unchecked_idx
  ON public.digest_sends (sent_at) WHERE checked_at IS NULL AND resend_id IS NOT NULL;

ALTER TABLE public.digest_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digest_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digest_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.digest_subscribers, public.digest_issues, public.digest_sends FROM anon, authenticated;
GRANT ALL ON public.digest_subscribers, public.digest_issues, public.digest_sends TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.digest_sends_id_seq TO service_role;

-- Auto-subscribe: every registered user, listing owner and active newsletter
-- subscriber gets a row (status 'subscribed') unless they already have one.
-- An existing row is never touched, so an unsubscribe sticks.
CREATE OR REPLACE FUNCTION public.digest_sync_subscribers()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH src AS (
    SELECT lower(trim(email)) AS email, 'user' AS source, 1 AS pri FROM users
    UNION ALL
    SELECT lower(trim(email)), 'listing', 2 FROM submission_contacts
    UNION ALL
    SELECT lower(trim(email)), 'newsletter', 3 FROM newsletter_subscriptions WHERE is_active
  ), one AS (
    SELECT DISTINCT ON (email) email, source FROM src
    WHERE email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'
    ORDER BY email, pri
  ), ins AS (
    INSERT INTO digest_subscribers (email, source)
    SELECT email, source FROM one
    ON CONFLICT (email) DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::int FROM ins
$$;

-- The week's real signals for every public listing with any activity.
CREATE OR REPLACE FUNCTION public.digest_week_signals(p_since timestamptz, p_until timestamptz)
RETURNS TABLE (
  id uuid, title text, url text, description text, category text, logo text, tier text,
  views bigint, clicks bigint, votes bigint, comments bigint, is_new boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH a AS (
    SELECT submission_id, sum(views)::bigint AS views, sum(clicks)::bigint AS clicks
    FROM submission_analytics_daily
    WHERE date >= p_since::date AND date <= p_until::date
    GROUP BY 1
  ), v AS (
    SELECT submission_id, count(*)::bigint AS votes FROM votes
    WHERE vote_type = 'upvote' AND created_at >= p_since AND created_at < p_until
    GROUP BY 1
  ), c AS (
    SELECT submission_id, count(*)::bigint AS comments FROM comments
    WHERE created_at >= p_since AND created_at < p_until
    GROUP BY 1
  )
  SELECT s.id, s.title, s.url, s.description, s.category, s.logo, s.tier,
         coalesce(a.views, 0), coalesce(a.clicks, 0), coalesce(v.votes, 0), coalesce(c.comments, 0),
         (coalesce(s.submitted_at, s.created_at) >= p_since)
  FROM software_submissions s
  LEFT JOIN a ON a.submission_id = s.id
  LEFT JOIN v ON v.submission_id = s.id
  LEFT JOIN c ON c.submission_id = s.id
  WHERE s.status = 'approved'
    AND (a.views > 0 OR a.clicks > 0 OR v.votes > 0 OR c.comments > 0
         OR coalesce(s.submitted_at, s.created_at) >= p_since)
  ORDER BY coalesce(a.views, 0) DESC
  LIMIT 500
$$;

-- Who is still due this issue: subscribed, not yet claimed for it, not on an
-- excluded domain (our own mailboxes).
CREATE OR REPLACE FUNCTION public.digest_due_recipients(p_issue uuid, p_limit integer, p_exclude_domains text[] DEFAULT '{}')
RETURNS TABLE (email text, token text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.email, d.token
  FROM digest_subscribers d
  WHERE d.status = 'subscribed'
    AND NOT (split_part(d.email, '@', 2) = ANY (coalesce(p_exclude_domains, '{}')))
    AND NOT EXISTS (SELECT 1 FROM digest_sends s WHERE s.issue_id = p_issue AND s.email = d.email)
  ORDER BY d.created_at, d.email
  LIMIT greatest(1, least(p_limit, 500))
$$;

-- Listings owned by these addresses (via submission_contacts), with the week's numbers.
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
    AND s.status IN ('approved', 'adult', 'badge_required', 'pending')
  ORDER BY lower(c.email), s.created_at
$$;

REVOKE ALL ON FUNCTION public.digest_sync_subscribers() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.digest_week_signals(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.digest_due_recipients(uuid, integer, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.digest_owned_listings(text[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.digest_sync_subscribers() TO service_role;
GRANT EXECUTE ON FUNCTION public.digest_week_signals(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.digest_due_recipients(uuid, integer, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.digest_owned_listings(text[], timestamptz) TO service_role;

-- The `weekly-digest` job (pg_net -> the edge function, every 10 minutes) is
-- scheduled per deployment, because its URL is the project's own:
--
--   SELECT cron.schedule('weekly-digest', '*/10 * * * *', $job$
--     SELECT net.http_post(
--       url := '<SUPABASE_URL>/functions/v1/weekly-digest',
--       headers := '{"Content-Type": "application/json"}'::jsonb,
--       body := '{}'::jsonb,
--       timeout_milliseconds := 140000
--     )
--   $job$);
--
-- The function only creates an issue after Tuesday 15:00 UTC and only one per
-- ISO week, so calling it more often sends nothing extra.

NOTIFY pgrst, 'reload schema';
