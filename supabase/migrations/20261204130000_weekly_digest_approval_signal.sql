-- Count actual approval transitions as a weekly signal. There was no prior
-- approval timestamp or status history, so existing rows are left NULL rather
-- than assigning them an invented approval date.
ALTER TABLE public.software_submissions
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;

CREATE OR REPLACE FUNCTION public.digest_capture_approval_time()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('approved', 'adult', 'badge_required') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.approved_at := coalesce(NEW.approved_at, now());
    ELSIF coalesce(OLD.status, '') NOT IN ('approved', 'adult', 'badge_required') THEN
      NEW.approved_at := now();
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS z_digest_capture_approval_time ON public.software_submissions;
CREATE TRIGGER z_digest_capture_approval_time
  BEFORE INSERT OR UPDATE OF status ON public.software_submissions
  FOR EACH ROW EXECUTE FUNCTION public.digest_capture_approval_time();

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
         coalesce(s.approved_at >= p_since AND s.approved_at < p_until, false)
  FROM software_submissions s
  LEFT JOIN a ON a.submission_id = s.id
  LEFT JOIN v ON v.submission_id = s.id
  LEFT JOIN c ON c.submission_id = s.id
  WHERE s.status = 'approved'
    AND (a.views > 0 OR a.clicks > 0 OR v.votes > 0 OR c.comments > 0
         OR (s.approved_at >= p_since AND s.approved_at < p_until))
  ORDER BY coalesce(a.views, 0) DESC
  LIMIT 500
$$;

REVOKE ALL ON FUNCTION public.digest_capture_approval_time() FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
